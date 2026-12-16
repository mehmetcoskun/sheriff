import { describe, expect, it } from 'vitest';
import { isUnitTestFile, testsStep } from '#src/steps/tools/tests-step';
import { findingsOf, linkTools, makeApp, makeProject } from './fixture';

const PASSING_TEST = "import { expect, it } from 'vitest';\n\nit('adds', () => {\n  expect(1 + 1).toBe(2);\n});\n";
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
    expect(findingsOf(await testsStep.run(makeApp(dir, { dependencies: ['vitest'] }), dir)).length).toBeGreaterThan(0);
    expect(await testsStep.run(makeApp(dir), dir)).toEqual([{ file: 'package.json', text: '1 test dosyası var ama vitest ya da jest kurulu değil' }]);
  });

  it('does not apply without unit test files, and end-to-end specs do not count', async () => {
    const dir = await makeProject({ 'package.json': '{}', 'src/app.e2e-spec.ts': PASSING_TEST });
    expect(await testsStep.run(makeApp(dir, { dependencies: ['vitest'] }), dir)).toEqual({ reason: 'test dosyası yok' });
    expect([isUnitTestFile('src/a.spec.tsx'), isUnitTestFile('src/__tests__/a.ts'), isUnitTestFile('src/a.e2e-spec.ts')]).toEqual([true, true, false]);
  });
});
