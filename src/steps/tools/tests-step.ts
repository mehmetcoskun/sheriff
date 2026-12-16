import { realpathSync } from 'node:fs';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { appBin } from '#src/source/app-bin';
import { MANIFEST_FILE } from '#src/source/known-names';
import { projectFiles, userIgnoredFiles } from '#src/source/project-files';
import { runCommand } from '#src/source/run-command';
import type { App, Finding, Step, StepOutcome } from '#src/types';
import { readTestReport, type TestReport } from './test-report';
import { tail, toolError } from './tool-output';

const RUN = 'run';
const NO_CACHE = '--no-cache';
const JEST_JSON = '--json';

// What to run with, and whether the files sheriff.json leaves out could be kept out of the run.
type Command = { argv: string[]; isExcluding: boolean };
// `tests`: the test files of the shared inventory; `ignored`: the ones sheriff.json leaves out, both relative to the app.
type Files = { tests: string[]; ignored: string[] };
type Runner = { bin: string; command: (bin: string, scratch: string, files: Files) => Promise<Command> };

// Only code files are tests; a README or snapshot inside __tests__ is not.
const UNIT_TEST_FILE = /(\.(test|spec)\.[cm]?[jt]sx?$|(^|\/)__tests__\/.*\.[cm]?[jt]sx?$)/;
const E2E_TEST_FILE = /\.e2e-spec\.[cm]?[jt]sx?$/;
const REPORT_FILE = 'report.json';
const FS_CACHE_FLAG = '--no-fsModuleCache';
const FS_CACHE_OPTION = /^\s+--fsModuleCache\s/m;
const EXCLUDE_OPTION = /^\s+--exclude\s/m;
const GLOB_SPECIAL = /[*?[\]{}()!\\]/g;

// Runners keep caches inside the app; they are switched off or sent to a scratch folder so a check never writes into the project.
async function vitestCommand(bin: string, scratch: string, { ignored }: Files): Promise<Command> {
  const { stdout } = await runCommand([bin, RUN, '--help'], scratch);
  // Vitest 5 caches modules on disk by default; older versions keep that behind an experimental switch that is off.
  const cacheFlags = FS_CACHE_OPTION.test(stdout) ? [NO_CACHE, FS_CACHE_FLAG] : [NO_CACHE];
  const isExcluding = EXCLUDE_OPTION.test(stdout);
  const excludes = isExcluding ? ignored.map((path) => `--exclude=${path.replace(GLOB_SPECIAL, '\\$&')}`) : [];
  return { argv: [bin, RUN, ...cacheFlags, ...excludes, '--reporter=json', `--outputFile=${join(scratch, REPORT_FILE)}`], isExcluding };
}

// Jest cannot add to its own ignore list from the command line, so with files left out it is handed the rest by path; its testMatch still applies.
function jestCommand(bin: string, scratch: string, { tests, ignored }: Files): Promise<Command> {
  const paths = ignored.length > 0 ? ['--runTestsByPath', ...tests] : [];
  const argv = [bin, '--ci', JEST_JSON, `--outputFile=${join(scratch, REPORT_FILE)}`, `--cacheDirectory=${join(scratch, 'cache')}`, ...paths];
  return Promise.resolve({ argv, isExcluding: true });
}

const RUNNERS: Record<string, Runner> = {
  vitest: { bin: 'vitest', command: vitestCommand },
  jest: { bin: 'jest', command: jestCommand },
  'jest-expo': { bin: 'jest', command: jestCommand },
};

export function isUnitTestFile(path: string): boolean {
  return UNIT_TEST_FILE.test(path) && !E2E_TEST_FILE.test(path);
}

function runnerOf(app: App): Runner | null {
  const name = Object.keys(RUNNERS).find((dependency) => app.dependencies.includes(dependency));
  return name ? (RUNNERS[name] ?? null) : null;
}

// R2.19: the report shows how many tests ran, so a step that passes on a handful of tests reads as such.
function countNote({ passed, failed, skipped }: TestReport['counts'], files: number): Finding {
  const skippedText = skipped > 0 ? `, ${String(skipped)} atlandı` : '';
  return { file: '', text: `${String(passed + failed)} test çalıştı (${String(files)} dosya): ${String(passed)} geçti, ${String(failed)} kaldı${skippedText}` };
}

// A test file the runner's own include pattern leaves out would otherwise pass without ever running.
async function runTests(app: App, bin: string, runner: Runner, tests: string[]): Promise<StepOutcome> {
  const ignored = (await userIgnoredFiles(app)).filter(isUnitTestFile);
  const scratch = await mkdtemp(join(tmpdir(), 'sheriff-tests-'));
  try {
    const command = await runner.command(bin, scratch, { tests, ignored });
    const { code, output } = await runCommand(command.argv, app.dir);
    const report = await readTestReport(join(scratch, REPORT_FILE), realpathSync(app.dir));
    if (!report) return code === 0 ? [toolError('test koşucusu rapor üretmedi', MANIFEST_FILE)] : tail(output);
    const notRun = tests
      .filter((test) => !report.ran.includes(test))
      .map((file) => ({ file, text: 'test dosyası koşucu tarafından çalıştırılmadı (include ayarının dışında)' }));
    const skipped = report.skipped
      .filter((file) => tests.includes(file))
      .map((file) => ({ file, text: 'dosyadaki bütün testler atlanmış (skip/todo); hiçbiri çalışmadı' }));
    const failures = code !== 0 && report.failures.length === 0 ? tail(output) : report.failures;
    // A runner that cannot leave files out ran them anyway; the run is still reported, with what it could not honour.
    const unexcluded = command.isExcluding
      ? []
      : ignored.map((file) => ({ file, text: 'ignore ile dışlanan test dosyası bu koşucu sürümünde dışlanamadı (--exclude yok); yine çalıştı' }));
    return { findings: [...failures, ...notRun, ...skipped, ...unexcluded], notes: [countNote(report.counts, report.ran.length)] };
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
    if (!runner || !bin) return [{ file: MANIFEST_FILE, text: `${tests.length} test dosyası var ama vitest ya da jest kurulu değil` }];
    return runTests(app, bin, runner, tests);
  },
};
