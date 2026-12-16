import { writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { parseOptions } from '#src/cli-options';
import { runCommand } from '#src/source/run-command';
import { stagingStep } from '#src/steps/staging-step';
import { makeApp, makeProject } from './fixture';

const CLI = join(import.meta.dirname, '..', 'src', 'cli.ts');
const HOOK_ENV = process.env['GIT_INDEX_FILE'];

afterEach(() => {
  if (HOOK_ENV === undefined) delete process.env['GIT_INDEX_FILE'];
  else process.env['GIT_INDEX_FILE'] = HOOK_ENV;
});

describe('stagingStep', () => {
  it('fails a file staged and then changed again, and passes fully staged ones', async () => {
    const dir = await makeProject({ 'a.ts': 'export const a = 1;\n', 'b.ts': 'export const b = 1;\n' });
    await runCommand(['git', 'add', 'a.ts', 'b.ts'], dir);
    expect(await stagingStep.run(makeApp(dir), dir)).toEqual([]);
    await writeFile(join(dir, 'a.ts'), 'export const a = 2;\n');
    expect(await stagingStep.run(makeApp(dir), dir)).toEqual([
      { file: 'a.ts', text: 'dosya kısmen stage edilmiş; denetim çalışma ağacına bakıyor, önce tamamını ekle ya da stash et' },
    ]);
  });
});

describe('stagingStep errors', () => {
  it('fails once when git cannot read the index, instead of passing', async () => {
    const dir = await makeProject({ 'a.ts': 'export const a = 1;\n' });
    await writeFile(join(dir, '.git', 'index'), 'not an index');
    const findings = await stagingStep.run(makeApp(dir), dir);
    expect(findings).toEqual([{ file: '', text: expect.stringMatching(/^git diff çalışmadı: /) }]);
  });
});

describe('hook mode', () => {
  it('turns on with --hook or inside a git hook, and adds the staging step to the report', async () => {
    delete process.env['GIT_INDEX_FILE'];
    expect([parseOptions([]).isHook, parseOptions(['--hook']).isHook]).toEqual([false, true]);
    process.env['GIT_INDEX_FILE'] = '.git/index';
    expect(parseOptions([]).isHook).toBe(true);
    const root = await makeProject({ 'web/package.json': JSON.stringify({ name: 'web' }) });
    const report = JSON.parse((await runCommand(['bun', CLI, '--json', '--hook', 'web'], root)).stdout);
    expect(report.results.repo.staging).toMatchObject({ status: 'pass' });
  });
});
