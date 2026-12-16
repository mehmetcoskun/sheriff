import { appBin } from '#src/source/app-bin';
import { runCommand } from '#src/source/run-command';
import { sourceFiles } from '#src/source/source-files';
import type { App, Step } from '#src/types';
import { tail } from './tool-output';

type Runner = { bin: string; args: string[] };

const UNIT_TEST_FILE = /(\.(test|spec)\.[cm]?[jt]sx?$|(^|\/)__tests__\/)/;
const E2E_TEST_FILE = /\.e2e-spec\.[cm]?[jt]sx?$/;
const RUNNERS: Record<string, Runner> = {
  vitest: { bin: 'vitest', args: ['run'] },
  jest: { bin: 'jest', args: ['--ci'] },
  'jest-expo': { bin: 'jest', args: ['--ci'] },
};

export function isUnitTestFile(path: string): boolean {
  return UNIT_TEST_FILE.test(path) && !E2E_TEST_FILE.test(path);
}

function runnerOf(app: App): Runner | null {
  const name = Object.keys(RUNNERS).find((dependency) => app.dependencies.includes(dependency));
  return name ? (RUNNERS[name] ?? null) : null;
}

// End-to-end tests run before push, so only unit test files decide whether this step applies.
export const testsStep: Step = {
  key: 'tests',
  title: 'Birim testleri',
  run: async (app, root) => {
    const tests = (await sourceFiles(app)).filter(isUnitTestFile);
    if (tests.length === 0) return { reason: 'test dosyası yok' };
    const runner = runnerOf(app);
    const bin = runner ? appBin(app.dir, root, runner.bin) : null;
    if (!runner || !bin) return [{ file: 'package.json', text: `${tests.length} test dosyası var ama vitest ya da jest kurulu değil` }];
    const { code, output } = await runCommand([bin, ...runner.args], app.dir);
    return code === 0 ? [] : tail(output);
  },
};
