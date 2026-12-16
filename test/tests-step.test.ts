import { chmod, readdir } from 'node:fs/promises';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { isUnitTestFile, testsStep } from '#src/steps/tools/tests-step';
import { linkTools, makeApp, makeProject } from './fixture';

const PASSING_TEST = "import { expect, it } from 'vitest';\n\nit('adds', () => {\n  expect(1 + 1).toBe(2);\n});\n";
const EXECUTABLE = 0o755;
// Stands in for jest: it refuses to run unless its cache goes elsewhere, then writes the report jest --json would.
const FAKE_JEST = [
  '#!/bin/sh',
  'case "$*" in *--cacheDirectory=*) ;; *) exit 9 ;; esac',
  'for arg in "$@"; do case "$arg" in --outputFile=*) out="${arg#--outputFile=}" ;; esac; done',
  'printf \'{"testResults":[{"name":"%s/src/sum.test.ts","status":"failed","assertionResults":[{"fullName":"adds","status":"failed","failureMessages":["expected 3\\\\nat x"]}]}]}\' "$(pwd -P)" > "$out"',
  'exit 1',
].join('\n');
const FAILING_TEST = "import { expect, it } from 'vitest';\n\nit('adds', () => {\n  expect(1 + 1).toBe(3);\n});\n";

describe('testsStep', () => {
  it('runs the app’s own vitest without a test script', async () => {
    const dir = await makeProject({ 'package.json': '{}', 'src/sum.test.ts': PASSING_TEST });
    await linkTools(dir);
    expect(await testsStep.run(makeApp(dir, { dependencies: ['vitest'] }), dir)).toEqual([]);
  });

  it('fails a failing test and a test file without a runner', async () => {
    const dir = await makeProject({ 'package.json': '{}', 'src/sum.test.ts': FAILING_TEST });
    await linkTools(dir);
    expect(await testsStep.run(makeApp(dir, { dependencies: ['vitest'] }), dir)).toEqual([
      { file: 'src/sum.test.ts', text: 'adds: AssertionError: expected 2 to be 3 // Object.is equality' },
    ]);
    expect(await testsStep.run(makeApp(dir), dir)).toEqual([{ file: 'package.json', text: '1 test dosyası var ama vitest ya da jest kurulu değil' }]);
  });

  it('finds JavaScript test files of every extension and writes no cache into the app', async () => {
    const test = "import { expect, it } from 'vitest';\n\nit('adds', () => {\n  expect(1 + 1).toBe(2);\n});\n";
    const dir = await makeProject({ 'package.json': '{"type":"module"}', 'src/sum.test.mjs': test, 'src/mul.spec.js': test });
    await linkTools(dir);
    expect(await testsStep.run(makeApp(dir, { dependencies: ['vitest'] }), dir)).toEqual([]);
    expect(await readdir(join(dir, 'node_modules'))).toEqual(['.bin', 'typescript', 'vitest']);
  });

  it('fails a test file the runner config leaves out', async () => {
    const dir = await makeProject({
      'package.json': '{}',
      'vitest.config.ts': "export default { test: { include: ['src/**/*.spec.ts'], passWithNoTests: true } };\n",
      'src/sum.test.ts': PASSING_TEST,
      'src/mul.spec.ts': PASSING_TEST,
    });
    await linkTools(dir);
    expect(await testsStep.run(makeApp(dir, { dependencies: ['vitest'] }), dir)).toEqual([
      { file: 'src/sum.test.ts', text: 'test dosyası koşucu tarafından çalıştırılmadı (include ayarının dışında)' },
    ]);
  });

  it('runs jest for jest-expo apps with its cache outside the app and reads its JSON report', async () => {
    const dir = await makeProject({ 'package.json': '{}', 'src/sum.test.ts': PASSING_TEST, 'node_modules/.bin/jest': FAKE_JEST });
    await chmod(join(dir, 'node_modules', '.bin', 'jest'), EXECUTABLE);
    expect(await testsStep.run(makeApp(dir, { dependencies: ['jest-expo'] }), dir)).toEqual([{ file: 'src/sum.test.ts', text: 'adds: expected 3' }]);
    expect(await readdir(join(dir, 'node_modules'))).toEqual(['.bin']);
  });

  it('does not apply without unit test files, and end-to-end specs do not count', async () => {
    const dir = await makeProject({ 'package.json': '{}', 'src/app.e2e-spec.ts': PASSING_TEST });
    expect(await testsStep.run(makeApp(dir, { dependencies: ['vitest'] }), dir)).toEqual({ reason: 'test dosyası yok' });
    expect([
      isUnitTestFile('src/a.spec.tsx'),
      isUnitTestFile('src/__tests__/a.ts'),
      isUnitTestFile('src/a.e2e-spec.ts'),
      isUnitTestFile('src/a.test.cts'),
      isUnitTestFile('src/__tests__/README.md'),
      isUnitTestFile('src/__tests__/__snapshots__/a.ts.snap'),
    ]).toEqual([true, true, false, true, false, false]);
  });

  it('fails a file whose every test is skipped, but not one that skips some', async () => {
    const allSkipped = "import { expect, it } from 'vitest';\n\nit.skip('adds', () => {\n  expect(1 + 1).toBe(2);\n});\nit.todo('subtracts');\n";
    const someSkipped = `${PASSING_TEST}it.skip('later', () => {});\n`;
    const dir = await makeProject({ 'package.json': '{}', 'src/skipped.test.ts': allSkipped, 'src/partly.test.ts': someSkipped });
    await linkTools(dir);
    expect(await testsStep.run(makeApp(dir, { dependencies: ['vitest'] }), dir)).toEqual([
      { file: 'src/skipped.test.ts', text: 'dosyadaki bütün testler atlanmış (skip/todo); hiçbiri çalışmadı' },
    ]);
  });
});

describe('testsStep and sheriff.json ignores', () => {
  it('keeps an ignored test file out of the vitest run', async () => {
    const dir = await makeProject({ 'package.json': '{}', 'src/sum.test.ts': PASSING_TEST, 'src/legacy/old.test.ts': FAILING_TEST });
    await linkTools(dir);
    expect(await testsStep.run(makeApp(dir, { dependencies: ['vitest'], ignore: ['src/legacy/**'] }), dir)).toEqual([]);
  });

  it('drops a failure of an ignored file that jest still ran', async () => {
    const files = { 'package.json': '{}', 'src/sum.test.ts': PASSING_TEST, 'src/ok.test.ts': PASSING_TEST, 'node_modules/.bin/jest': FAKE_JEST };
    const dir = await makeProject(files);
    await chmod(join(dir, 'node_modules', '.bin', 'jest'), EXECUTABLE);
    expect(await testsStep.run(makeApp(dir, { dependencies: ['jest'], ignore: ['src/sum.test.ts'] }), dir)).toEqual([
      { file: 'src/ok.test.ts', text: 'test dosyası koşucu tarafından çalıştırılmadı (include ayarının dışında)' },
    ]);
  });
});
