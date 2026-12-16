import { existsSync } from 'node:fs';
import { chmod, mkdir, mkdtemp, readFile, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { parseOptions } from '#src/cli-options';
import { takeHookIndex } from '#src/source/index-snapshot';
import { runCommand } from '#src/source/run-command';
import { CLI, EXECUTABLE, linkTools, makeProject } from './fixture';

const GOOD = "export const a = 'x';\n";
const BAD = 'export const a = "x"\n';
const HOOK_ENV = process.env['GIT_INDEX_FILE'];
// Runs inside the checked app's own tests: the hook's index must not reach the tools the check starts.
const ENV_TEST =
  "import { expect, it } from 'vitest';\n\nit('runs without the hook index', () => {\n  expect(process.env['GIT_INDEX_FILE']).toBeUndefined();\n});\n";

afterEach(() => {
  if (HOOK_ENV === undefined) delete process.env['GIT_INDEX_FILE'];
  else process.env['GIT_INDEX_FILE'] = HOOK_ENV;
});

async function git(dir: string, ...args: string[]): Promise<number> {
  return (await runCommand(['git', '-c', 'user.name=test', '-c', 'user.email=test@example.com', ...args], dir)).code;
}

// A repository whose pre-commit hook saves sheriff's report, so a test reads what the hook saw in a real commit.
async function hookedRepo(): Promise<{ dir: string; report: string }> {
  const dir = await makeProject({
    '.gitignore': 'node_modules/\n.expo/\n',
    'web/.expo/state.json': '{"a":1}',
    'web/package.json': `${JSON.stringify({ name: 'web', devDependencies: { vitest: '5' } }, null, 2)}\n`,
    'web/env.test.ts': ENV_TEST,
    'web/.prettierrc.json': `${JSON.stringify({ singleQuote: true, printWidth: 160 }, null, 2)}\n`,
    'web/a.ts': GOOD,
    'web/b.ts': GOOD,
    'web/node_modules/marker.txt': 'kept\n',
  });
  await linkTools(dir);
  const report = join(await mkdtemp(join(tmpdir(), 'sheriff-report-')), 'report.json');
  await mkdir(join(dir, '.githooks'));
  await writeFile(join(dir, '.githooks', 'pre-commit'), `#!/bin/sh\nbun "${CLI}" --json web > "${report}"\nexit 0\n`);
  await chmod(join(dir, '.githooks', 'pre-commit'), EXECUTABLE);
  await git(dir, 'add', '.');
  await git(dir, 'commit', '-q', '--no-verify', '-m', 'base');
  await git(dir, 'config', 'core.hooksPath', '.githooks');
  return { dir, report };
}

async function stepSeen(report: string, key: string): Promise<{ status: string; files: string[] }> {
  const step = JSON.parse(await readFile(report, 'utf8')).results.web[key];
  return { status: step.status, files: step.items.map((item: { file: string }) => item.file) };
}

const formatSeen = (report: string): Promise<{ status: string; files: string[] }> => stepSeen(report, 'format');

// 0.003 minutes is 180 ms: far below the slow git's second, far above a timer's delay.
const SLOW_GIT_TIMEOUT_MINUTES = 0.003;

describe('hook mode checks the commit, not the working tree', () => {
  it('turns on with --hook or inside a git hook', () => {
    delete process.env['GIT_INDEX_FILE'];
    expect([parseOptions([]).isHook, parseOptions(['--hook']).isHook]).toEqual([false, true]);
    process.env['GIT_INDEX_FILE'] = '.git/index';
    expect(parseOptions([]).isHook).toBe(true);
    expect(takeHookIndex('/repo')).toBe('/repo/.git/index');
    expect([process.env['GIT_INDEX_FILE'], takeHookIndex('/repo')]).toEqual([undefined, null]);
  });

  it('fails a staged bad version even when the working tree was fixed afterwards', async () => {
    const { dir, report } = await hookedRepo();
    await writeFile(join(dir, 'web', 'a.ts'), BAD);
    await git(dir, 'add', 'web/a.ts');
    await writeFile(join(dir, 'web', 'a.ts'), GOOD);
    expect(await git(dir, 'commit', '-q', '-m', 'partly staged')).toBe(0);
    expect(await formatSeen(report)).toEqual({ status: 'fail', files: ['a.ts'] });
  });

  it('is not blocked by an unstaged broken edit or an untracked broken file, and leaves the repository as it was', async () => {
    const { dir, report } = await hookedRepo();
    await writeFile(join(dir, 'web', 'b.ts'), BAD);
    await writeFile(join(dir, 'web', 'c.ts'), BAD);
    await writeFile(join(dir, 'web', 'd.ts'), GOOD);
    await git(dir, 'add', 'web/d.ts');
    expect(await git(dir, 'commit', '-q', '-m', 'only d')).toBe(0);
    expect(await formatSeen(report)).toEqual({ status: 'pass', files: [] });
    expect(await stepSeen(report, 'tests')).toEqual({ status: 'pass', files: [] });
    expect(await readFile(join(dir, 'web', 'b.ts'), 'utf8')).toBe(BAD);
    expect(existsSync(join(dir, 'web', 'node_modules', 'marker.txt'))).toBe(true);
  });

  it('checks the files a path commit takes, through the temporary index git hands the hook', async () => {
    const { dir, report } = await hookedRepo();
    await writeFile(join(dir, 'web', 'a.ts'), BAD);
    await writeFile(join(dir, 'web', 'b.ts'), BAD);
    expect(await git(dir, 'commit', '-q', '-m', 'only a', 'web/a.ts')).toBe(0);
    expect(await formatSeen(report)).toEqual({ status: 'fail', files: ['a.ts'] });
  });
});

describe('hook mode setup and failures', () => {
  it('reads the root manifest the commit carries, not the one fixed afterwards in the working tree', async () => {
    const { dir, report } = await hookedRepo();
    await writeFile(join(dir, 'package.json'), '{ broken');
    await git(dir, 'add', 'package.json');
    await writeFile(join(dir, 'package.json'), `${JSON.stringify({ name: 'shop', private: true }, null, 2)}\n`);
    expect(await git(dir, 'commit', '-q', '-m', 'broken manifest')).toBe(0);
    const setup = JSON.parse(await readFile(report, 'utf8')).results.repo.setup;
    expect(setup.items.map((item: { text: string }) => item.text)).toContainEqual(expect.stringMatching(/^kök package.json /));
  });

  it('reports a snapshot it cannot build as one failing step instead of crashing', async () => {
    const { dir } = await hookedRepo();
    const run = await runCommand(['bun', CLI, '--json', '--hook'], dir, { env: { GIT_INDEX_FILE: join(dir, 'missing-index') } });
    const result = JSON.parse(run.stdout).results.repo.snapshot;
    expect([run.code, result.status, result.isToolError, result.items[0].text]).toEqual([
      1,
      'fail',
      true,
      expect.stringContaining('commit görüntüsü kurulamadı'),
    ]);
  });

  it('reports a git timeout while finding the apps or building the snapshot as a tool error in valid JSON (review 15)', async () => {
    const { dir } = await hookedRepo();
    // A git that takes a second to start, so the timeout fires first however loaded the machine is.
    const realGit = (await runCommand(['sh', '-c', 'command -v git'], dir)).stdout.trim();
    const slowBin = await mkdtemp(join(tmpdir(), 'slow-git-'));
    await writeFile(join(slowBin, 'git'), `#!/bin/sh\nsleep 1\nexec ${realGit} "$@"\n`);
    await chmod(join(slowBin, 'git'), EXECUTABLE);
    const env = { SHERIFF_TOOL_TIMEOUT_MINUTES: String(SLOW_GIT_TIMEOUT_MINUTES), PATH: `${slowBin}:${process.env['PATH'] ?? ''}` };
    const plain = await runCommand(['bun', CLI, '--json'], dir, { env });
    expect([plain.code, JSON.parse(plain.stdout).results.repo.discovery]).toEqual([
      1,
      expect.objectContaining({
        status: 'fail',
        isToolError: true,
        items: [{ file: '', text: expect.stringMatching(/^uygulamalar aranamadı.*araç hatası: .*zaman aşımı/) }],
      }),
    ]);
    const hooked = await runCommand(['bun', CLI, '--json', '--hook'], dir, { env: { ...env, GIT_INDEX_FILE: join(dir, '.git', 'index') } });
    expect(JSON.parse(hooked.stdout).results.repo.snapshot.items[0].text).toMatch(/^commit görüntüsü kurulamadı.*araç hatası: .*zaman aşımı/);
  });

  it('reports a temporary folder it cannot create as the same failing step', async () => {
    const { dir } = await hookedRepo();
    const run = await runCommand(['bun', CLI, '--json', '--hook'], dir, { env: { TMPDIR: join(dir, 'missing', 'tmp') } });
    const result = JSON.parse(run.stdout).results.repo.snapshot;
    expect([run.code, result.status, result.items[0].text]).toEqual([1, 'fail', expect.stringContaining('ENOENT')]);
  });
});
