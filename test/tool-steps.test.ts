import { writeFile } from 'node:fs/promises';
import { runCommand } from '#src/source/run-command';
import { formatStep, lintStep, packagesStep, testsStep, typesStep } from '#src/steps/tool-steps';
import { describe, expect, it } from 'vitest';
import { makeApp, makeProject } from './fixture';

const LOCAL_PACKAGE = (name: string): string => JSON.stringify({ name, version: '1.0.0' });

describe('packagesStep', () => {
  it('passes when bun.lock matches package.json and fails once package.json is edited by hand', async () => {
    const dir = await makeProject({
      'a/package.json': LOCAL_PACKAGE('a'),
      'b/package.json': LOCAL_PACKAGE('b'),
      'package.json': JSON.stringify({ name: 'x', dependencies: { a: 'file:./a' } }),
    });
    await runCommand(['bun', 'install'], dir);
    expect(await packagesStep.run(makeApp(dir), dir)).toEqual([]);
    await writeFile(`${dir}/package.json`, JSON.stringify({ name: 'x', dependencies: { a: 'file:./a', b: 'file:./b' } }));
    expect(await packagesStep.run(makeApp(dir), dir)).toHaveLength(1);
  });
});

describe('script steps', () => {
  it('turns unix-format lint lines and tsc errors into findings', async () => {
    const dir = await makeProject({
      'package.json': JSON.stringify({ scripts: { lint: 'bun lint.ts', typecheck: 'bun types.ts' } }),
      'lint.ts': "console.log('src/a.ts:3:5: eslint(no-var): Unexpected var'); process.exit(1);",
      'types.ts': "console.log('src/a.ts(7,2): error TS2322: Type mismatch'); process.exit(1);",
    });
    expect(await lintStep.run(makeApp(dir), dir)).toEqual([{ file: 'src/a.ts', line: 3, text: 'eslint(no-var): Unexpected var' }]);
    expect(await typesStep.run(makeApp(dir), dir)).toEqual([{ file: 'src/a.ts', line: 7, text: 'TS2322: Type mismatch' }]);
  });

  it('passes and fails with the test script exit code', async () => {
    const passing = await makeProject({ 'package.json': JSON.stringify({ scripts: { test: 'bun -e 0' } }) });
    const failing = await makeProject({ 'package.json': JSON.stringify({ scripts: { test: 'bun -e "process.exit(1)"' } }) });
    expect(await testsStep.run(makeApp(passing), passing)).toEqual([]);
    expect((await testsStep.run(makeApp(failing), failing)).length).toBeGreaterThan(0);
  });
});

describe('formatStep', () => {
  it('reports a file prettier would rewrite', async () => {
    const dir = await makeProject({
      '.prettierrc.json': JSON.stringify({ singleQuote: true, printWidth: 160 }),
      'src/good.ts': "export const a = 'x';\n",
      'src/bad.ts': 'export const a = "x"\n',
    });
    expect(await formatStep.run(makeApp(dir), dir)).toEqual([{ file: 'src/bad.ts', text: 'prettier biçiminde değil' }]);
  });
});
