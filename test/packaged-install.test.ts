import { mkdtemp, readdir } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { beforeAll, describe, expect, it } from 'vitest';
import { runCommand } from '#src/source/run-command';
import { makeProject } from './fixture';

const SHERIFF_DIR = join(import.meta.dirname, '..');
const INSTALL_TIMEOUT = 240_000;

type StepResult = { status: string; items: { file: string; text: string }[] };

// Sheriff as a consumer gets it: packed by bun, installed from the tarball into a git repository that ignores node_modules, never run from its source folder.
async function installedProject(): Promise<string> {
  const packDir = await mkdtemp(join(tmpdir(), 'sheriff-pack-'));
  const pack = await runCommand(['bun', 'pm', 'pack', '--destination', packDir], SHERIFF_DIR);
  if (pack.code !== 0) throw new Error(pack.output);
  const [tarball] = (await readdir(packDir)).filter((name) => name.endsWith('.tgz'));
  const root = await makeProject({
    '.gitignore': 'node_modules\n',
    'package.json': JSON.stringify({ name: 'root', private: true, scripts: { check: 'sheriff' } }),
    'sheriff.json': JSON.stringify({
      lintExceptions: [{ app: 'api', rule: 'eslint/no-console', files: ['src/main.ts'], reason: 'CLI çıktısı konsola yazılır' }],
    }),
    'api/package.json': JSON.stringify({ name: 'api', devDependencies: { typescript: '7.0.2' } }),
    'api/tsconfig.json': JSON.stringify({ compilerOptions: { strict: true, module: 'Preserve', moduleResolution: 'bundler', types: [] }, include: ['src'] }),
    'api/src/main.ts': "console.log('ready');\nexport const port = 1;\n",
    'tool/package.json': JSON.stringify({ name: 'tool' }),
    'tool/tsconfig.json': JSON.stringify({ compilerOptions: { strict: true, module: 'Preserve', moduleResolution: 'bundler', types: [] }, include: ['src'] }),
    'tool/src/main.ts': 'export const name = 1;\n',
  });
  const add = await runCommand(['bun', 'add', '-d', join(packDir, tarball ?? '')], root);
  if (add.code !== 0) throw new Error(add.output);
  return root;
}

describe('sheriff installed from its packed tarball (S3)', () => {
  let root = '';
  beforeAll(async () => {
    root = await installedProject();
  }, INSTALL_TIMEOUT);

  it(
    'syncs every app, the second sync has nothing left, and config, lint and format run without a tool error',
    async () => {
      const sheriff = (...args: string[]) => runCommand(['bun', join(root, 'node_modules', '.bin', 'sheriff'), ...args], root);
      const written = await sheriff('sync', '--write');
      expect(written.output).not.toContain('error:');
      expect(written.code).toBe(0);
      expect(await sheriff('sync')).toMatchObject({ code: 0, stdout: 'api\n  ✓ güncel\ntool\n  ✓ güncel\n' });
      // The app's own format script, as sync wrote it, settles the fixture's JSON before the check.
      for (const app of ['api', 'tool']) expect((await runCommand(['bun', 'run', 'format'], join(root, app))).code).toBe(0);
      const { stdout } = await sheriff('--json');
      const report = JSON.parse(stdout.slice(stdout.indexOf('{"')));
      for (const app of ['api', 'tool'])
        for (const step of ['config', 'types', 'lint', 'format']) {
          const result: StepResult = report.results[app][step];
          expect([app, step, result.status, result.items]).toEqual([app, step, 'pass', []]);
        }
    },
    INSTALL_TIMEOUT,
  );
});
