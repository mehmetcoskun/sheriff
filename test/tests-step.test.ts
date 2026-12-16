import { chmod, readdir } from 'node:fs/promises';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { isUnitTestFile, testsStep } from '#src/steps/tools/tests-step';
import type { App, Finding, StepOutcome } from '#src/types';
import { EXECUTABLE, linkTools, makeApp, makeProject } from './fixture';

// What the step finds, apart from the test count it notes beside it.
async function findingsOf(app: App, root: string): Promise<StepOutcome> {
  const outcome = await testsStep.run(app, root);
  return 'findings' in outcome ? outcome.findings : outcome;
}

async function notesOf(app: App, root: string): Promise<Finding[]> {
  const outcome = await testsStep.run(app, root);
  return 'notes' in outcome ? outcome.notes : [];
}

const PASSING_TEST = "import { expect, it } from 'vitest';\n\nit('adds', () => {\n  expect(1 + 1).toBe(2);\n});\n";
// Stands in for jest: it refuses to run unless its cache goes elsewhere, then writes the report jest --json would.
const FAKE_JEST = [
  '#!/bin/sh',
  'case "$*" in *--cacheDirectory=*) ;; *) exit 9 ;; esac',
  'for arg in "$@"; do case "$arg" in --outputFile=*) out="${arg#--outputFile=}" ;; esac; done',
  'printf \'{"testResults":[{"name":"%s/src/sum.test.ts","status":"failed","assertionResults":[{"fullName":"adds","status":"failed","failureMessages":["expected 3\\\\nat x"]}]}]}\' "$(pwd -P)" > "$out"',
  'exit 1',
].join('\n');
// Stands in for jest given paths: it reports each file after --runTestsByPath as passing, and runs nothing without them.
const PATH_JEST = [
  '#!/bin/sh',
  'results=""; byPath=0',
  'for arg in "$@"; do case "$arg" in --outputFile=*) out="${arg#--outputFile=}" ;; --runTestsByPath) byPath=1 ;; -*) ;; *) [ $byPath = 1 ] && results="$results{\\"name\\":\\"$(pwd -P)/$arg\\",\\"status\\":\\"passed\\",\\"assertionResults\\":[{\\"fullName\\":\\"adds\\",\\"status\\":\\"passed\\"}]}," ;; esac; done',
  'printf \'{"testResults":[%s]}\' "${results%,}" > "$out"',
].join('\n');
// Stands in for a vitest from before --exclude: its help does not list it, and it runs every test file.
const OLD_VITEST = [
  '#!/bin/sh',
  'case "$*" in *--help*) echo "  --reporter <name>  Reporter"; exit 0 ;; esac',
  'for arg in "$@"; do case "$arg" in --outputFile=*) out="${arg#--outputFile=}" ;; esac; done',
  'pass() { printf \'{"name":"%s/%s","status":"passed","assertionResults":[{"fullName":"adds","status":"passed"}]}\' "$(pwd -P)" "$1"; }',
  'printf \'{"testResults":[%s,%s]}\' "$(pass src/ok.test.ts)" "$(pass src/legacy/old.test.ts)" > "$out"',
].join('\n');
const FAILING_TEST = "import { expect, it } from 'vitest';\n\nit('adds', () => {\n  expect(1 + 1).toBe(3);\n});\n";

describe('testsStep', () => {
  it('runs the app’s own vitest without a test script', async () => {
    const dir = await makeProject({ 'package.json': '{}', 'src/sum.test.ts': PASSING_TEST });
    await linkTools(dir);
    expect(await findingsOf(makeApp(dir, { dependencies: ['vitest'] }), dir)).toEqual([]);
  });

  it('fails a failing test and a test file without a runner', async () => {
    const dir = await makeProject({ 'package.json': '{}', 'src/sum.test.ts': FAILING_TEST });
    await linkTools(dir);
    expect(await findingsOf(makeApp(dir, { dependencies: ['vitest'] }), dir)).toEqual([
      { file: 'src/sum.test.ts', text: 'adds: AssertionError: expected 2 to be 3 // Object.is equality' },
    ]);
    expect(await findingsOf(makeApp(dir), dir)).toEqual([{ file: 'package.json', text: '1 test dosyası var ama vitest ya da jest kurulu değil' }]);
  });

  it('finds JavaScript test files of every extension and writes no cache into the app', async () => {
    const test = "import { expect, it } from 'vitest';\n\nit('adds', () => {\n  expect(1 + 1).toBe(2);\n});\n";
    const dir = await makeProject({ 'package.json': '{"type":"module"}', 'src/sum.test.mjs': test, 'src/mul.spec.js': test });
    await linkTools(dir);
    expect(await findingsOf(makeApp(dir, { dependencies: ['vitest'] }), dir)).toEqual([]);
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
    expect(await findingsOf(makeApp(dir, { dependencies: ['vitest'] }), dir)).toEqual([
      { file: 'src/sum.test.ts', text: 'test dosyası koşucu tarafından çalıştırılmadı (include ayarının dışında)' },
    ]);
  });

  it('runs jest for jest-expo apps with its cache outside the app and reads its JSON report', async () => {
    const dir = await makeProject({ 'package.json': '{}', 'src/sum.test.ts': PASSING_TEST, 'node_modules/.bin/jest': FAKE_JEST });
    await chmod(join(dir, 'node_modules', '.bin', 'jest'), EXECUTABLE);
    expect(await findingsOf(makeApp(dir, { dependencies: ['jest-expo'] }), dir)).toEqual([{ file: 'src/sum.test.ts', text: 'adds: expected 3' }]);
    expect(await readdir(join(dir, 'node_modules'))).toEqual(['.bin']);
  });

  it('does not apply without unit test files, and end-to-end specs do not count', async () => {
    const dir = await makeProject({ 'package.json': '{}', 'src/app.e2e-spec.ts': PASSING_TEST });
    expect(await findingsOf(makeApp(dir, { dependencies: ['vitest'] }), dir)).toEqual({ reason: 'test dosyası yok' });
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
    expect(await findingsOf(makeApp(dir, { dependencies: ['vitest'] }), dir)).toEqual([
      { file: 'src/skipped.test.ts', text: 'dosyadaki bütün testler atlanmış (skip/todo); hiçbiri çalışmadı' },
    ]);
  });

  it('notes how many tests ran and how they ended (R2.19)', async () => {
    const someSkipped = `${PASSING_TEST}it.skip('later', () => {});\n`;
    const dir = await makeProject({ 'package.json': '{}', 'src/sum.test.ts': FAILING_TEST, 'src/partly.test.ts': someSkipped });
    await linkTools(dir);
    expect(await notesOf(makeApp(dir, { dependencies: ['vitest'] }), dir)).toEqual([
      { file: '', text: '2 test çalıştı (2 dosya): 1 geçti, 1 kaldı, 1 atlandı' },
    ]);
    const passing = await makeProject({ 'package.json': '{}', 'src/sum.test.ts': PASSING_TEST });
    await linkTools(passing);
    expect(await notesOf(makeApp(passing, { dependencies: ['vitest'] }), passing)).toEqual([{ file: '', text: '1 test çalıştı (1 dosya): 1 geçti, 0 kaldı' }]);
  });
});

describe('testsStep and sheriff.json ignores', () => {
  it('keeps an ignored test file out of the vitest run', async () => {
    const dir = await makeProject({ 'package.json': '{}', 'src/sum.test.ts': PASSING_TEST, 'src/legacy/old.test.ts': FAILING_TEST });
    await linkTools(dir);
    expect(await findingsOf(makeApp(dir, { dependencies: ['vitest'], ignore: ['src/legacy/**'] }), dir)).toEqual([]);
  });

  it('hands jest only the files left in, by path', async () => {
    const files = { 'package.json': '{}', 'src/ok.test.ts': PASSING_TEST, 'src/sum.test.ts': FAILING_TEST, 'node_modules/.bin/jest': PATH_JEST };
    const dir = await makeProject(files);
    await chmod(join(dir, 'node_modules', '.bin', 'jest'), EXECUTABLE);
    expect(await findingsOf(makeApp(dir, { dependencies: ['jest'], ignore: ['src/sum.test.ts'] }), dir)).toEqual([]);
    expect(await findingsOf(makeApp(dir, { dependencies: ['jest'] }), dir)).toEqual([
      { file: 'src/ok.test.ts', text: 'test dosyası koşucu tarafından çalıştırılmadı (include ayarının dışında)' },
      { file: 'src/sum.test.ts', text: 'test dosyası koşucu tarafından çalıştırılmadı (include ayarının dışında)' },
    ]);
  });

  it('says so when a vitest without --exclude ran an ignored file anyway', async () => {
    const files = { 'package.json': '{}', 'src/ok.test.ts': PASSING_TEST, 'src/legacy/old.test.ts': PASSING_TEST, 'node_modules/.bin/vitest': OLD_VITEST };
    const dir = await makeProject(files);
    await chmod(join(dir, 'node_modules', '.bin', 'vitest'), EXECUTABLE);
    expect(await findingsOf(makeApp(dir, { dependencies: ['vitest'], ignore: ['src/legacy/**'] }), dir)).toEqual([
      { file: 'src/legacy/old.test.ts', text: 'ignore ile dışlanan test dosyası bu koşucu sürümünde dışlanamadı (--exclude yok); yine çalıştı' },
    ]);
  });
});

describe('testsStep failures and tool errors (review 15)', () => {
  it('counts two failing tests of one name and message as two failures (review 15)', async () => {
    const twice = "import { expect, it } from 'vitest';\n\nit('adds', () => {\n  expect(1).toBe(2);\n});\nit('adds', () => {\n  expect(1).toBe(2);\n});\n";
    const dir = await makeProject({ 'package.json': '{}', 'src/sum.test.ts': twice });
    await linkTools(dir);
    const findings = await findingsOf(makeApp(dir, { dependencies: ['vitest'] }), dir);
    expect(Array.isArray(findings) ? findings.map((finding) => finding.text) : findings).toEqual([
      'adds: AssertionError: expected 1 to be 2 // Object.is equality',
      'adds: AssertionError: expected 1 to be 2 // Object.is equality (#2)',
    ]);
  });

  it('takes a runner that ends well without its report for a tool error', async () => {
    const silent = '#!/bin/sh\nexit 0\n';
    const dir = await makeProject({ 'package.json': '{}', 'src/sum.test.ts': PASSING_TEST, 'node_modules/.bin/jest': silent });
    await chmod(join(dir, 'node_modules', '.bin', 'jest'), EXECUTABLE);
    expect(await findingsOf(makeApp(dir, { dependencies: ['jest'] }), dir)).toEqual([
      { file: 'package.json', text: 'araç hatası: test koşucusu rapor üretmedi', isToolError: true },
    ]);
  });
});
