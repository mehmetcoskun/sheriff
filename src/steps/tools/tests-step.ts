import { realpathSync } from 'node:fs';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { appBin } from '#src/source/app-bin';
import { projectFiles, userIgnoredFiles } from '#src/source/project-files';
import { runCommand } from '#src/source/run-command';
import type { App, Finding, Step } from '#src/types';
import { readTestReport } from './test-report';
import { tail } from './tool-output';

// `ignored`: test files sheriff.json leaves out, relative to the app; a runner that can take them out of its own run does so.
type Runner = { bin: string; argv: (bin: string, scratch: string, ignored: string[]) => Promise<string[]> };

// Only code files are tests; a README or snapshot inside __tests__ is not.
const UNIT_TEST_FILE = /(\.(test|spec)\.[cm]?[jt]sx?$|(^|\/)__tests__\/.*\.[cm]?[jt]sx?$)/;
const E2E_TEST_FILE = /\.e2e-spec\.[cm]?[jt]sx?$/;
const REPORT_FILE = 'report.json';
const FS_CACHE_FLAG = '--no-fsModuleCache';
const FS_CACHE_OPTION = /^\s+--fsModuleCache\s/m;
const EXCLUDE_OPTION = /^\s+--exclude\s/m;
const GLOB_SPECIAL = /[*?[\]{}()!\\]/g;

// Runners keep caches inside the app; they are switched off or sent to a scratch folder so a check never writes into the project.
async function vitestArgv(bin: string, scratch: string, ignored: string[]): Promise<string[]> {
  const { stdout } = await runCommand([bin, 'run', '--help'], scratch);
  // Vitest 5 caches modules on disk by default; older versions keep that behind an experimental switch that is off.
  const cacheFlags = FS_CACHE_OPTION.test(stdout) ? ['--no-cache', FS_CACHE_FLAG] : ['--no-cache'];
  const excludes = EXCLUDE_OPTION.test(stdout) ? ignored.map((path) => `--exclude=${path.replace(GLOB_SPECIAL, '\\$&')}`) : [];
  return [bin, 'run', ...cacheFlags, ...excludes, '--reporter=json', `--outputFile=${join(scratch, REPORT_FILE)}`];
}

function jestArgv(bin: string, scratch: string): Promise<string[]> {
  return Promise.resolve([bin, '--ci', '--json', `--outputFile=${join(scratch, REPORT_FILE)}`, `--cacheDirectory=${join(scratch, 'cache')}`]);
}

const RUNNERS: Record<string, Runner> = {
  vitest: { bin: 'vitest', argv: vitestArgv },
  jest: { bin: 'jest', argv: jestArgv },
  'jest-expo': { bin: 'jest', argv: jestArgv },
};

export function isUnitTestFile(path: string): boolean {
  return UNIT_TEST_FILE.test(path) && !E2E_TEST_FILE.test(path);
}

function runnerOf(app: App): Runner | null {
  const name = Object.keys(RUNNERS).find((dependency) => app.dependencies.includes(dependency));
  return name ? (RUNNERS[name] ?? null) : null;
}

// A test file the runner's own include pattern leaves out would otherwise pass without ever running.
async function runTests(app: App, bin: string, runner: Runner, tests: string[]): Promise<Finding[]> {
  const ignored = (await userIgnoredFiles(app)).filter(isUnitTestFile);
  const scratch = await mkdtemp(join(tmpdir(), 'sheriff-tests-'));
  try {
    const { code, output } = await runCommand(await runner.argv(bin, scratch, ignored), app.dir);
    const report = await readTestReport(join(scratch, REPORT_FILE), realpathSync(app.dir));
    if (!report) return code === 0 ? [{ file: 'package.json', text: 'test koşucusu rapor üretmedi' }] : tail(output);
    const notRun = tests
      .filter((test) => !report.ran.includes(test))
      .map((file) => ({ file, text: 'test dosyası koşucu tarafından çalıştırılmadı (include ayarının dışında)' }));
    const skipped = report.skipped
      .filter((file) => tests.includes(file))
      .map((file) => ({ file, text: 'dosyadaki bütün testler atlanmış (skip/todo); hiçbiri çalışmadı' }));
    // Jest has no switch that adds to its own ignore list, so a left-out file that still ran is dropped from the report.
    const reported = report.failures.filter((failure) => !ignored.includes(failure.file));
    const failures = reported.length === 0 && code !== 0 && report.failures.length === 0 ? tail(output) : reported;
    return [...failures, ...notRun, ...skipped];
  } finally {
    await rm(scratch, { recursive: true, force: true });
  }
}

// End-to-end tests run before push, so only unit test files decide whether this step applies.
export const testsStep: Step = {
  key: 'tests',
  isInstallNeeded: true,
  title: 'Birim testleri',
  run: async (app, root) => {
    const tests = (await projectFiles(app)).filter(isUnitTestFile);
    if (tests.length === 0) return { reason: 'test dosyası yok' };
    const runner = runnerOf(app);
    const bin = runner ? appBin(app.dir, root, runner.bin) : null;
    if (!runner || !bin) return [{ file: 'package.json', text: `${tests.length} test dosyası var ama vitest ya da jest kurulu değil` }];
    return runTests(app, bin, runner, tests);
  },
};
