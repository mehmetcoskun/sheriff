#!/usr/bin/env bun
import { discoverApps, type Discovery } from './apps/discover-apps';
import { checkAppName, parseOptions, parseSyncOptions, UsageError, type CliOptions } from './cli-options';
import { checkCommitMessage } from './commit-msg';
import { formatReport } from './report/print-report';
import { DISCOVERY_STAGE, SNAPSHOT_STAGE, stageFailure } from './report/stage-failure';
import { hasFailure, runChecks, type Roots } from './run-checks';
import { SnapshotError, takeHookIndex, withIndexSnapshot } from './source/index-snapshot';
import { runSync } from './sync/sync-command';
import type { Report } from './types';

const USAGE = 'kullanım: sheriff [uygulama] [--json] [--quiet] [--hook] | sheriff sync [uygulama] [--write] | sheriff commit-msg <dosya>';
const COMMIT_MSG = 'commit-msg';
const SYNC = 'sync';
const USAGE_EXIT_CODE = 2;

async function commitMsg(args: string[]): Promise<number> {
  const [file, ...rest] = args;
  if (!file || rest.length > 0) throw new UsageError('commit-msg tek bir mesaj dosyası alır');
  const findings = await checkCommitMessage(file);
  for (const finding of findings) process.stderr.write(`✗ ${finding.text}\n`);
  return findings.length > 0 ? 1 : 0;
}

async function sync(args: string[]): Promise<number> {
  const options = parseSyncOptions(args);
  const root = process.cwd();
  if (options.only !== null)
    checkAppName(
      options.only,
      (await discoverApps(root)).apps.map((app) => app.name),
    );
  return runSync(root, options, (text) => process.stdout.write(`${text}\n`));
}

async function main(): Promise<number> {
  const [command, ...rest] = process.argv.slice(2);
  if (command === COMMIT_MSG) return commitMsg(rest);
  if (command === SYNC) return sync(rest);
  const options = parseOptions(process.argv.slice(2));
  const root = process.cwd();
  const hookIndex = takeHookIndex(root);
  if (!options.isHook) return checkAndReport({ repo: root, apps: root }, options);
  try {
    return await withIndexSnapshot(root, hookIndex, (snapshot) => checkAndReport({ repo: root, apps: snapshot }, options));
  } catch (error) {
    if (!(error instanceof SnapshotError)) throw error;
    // Without the snapshot nothing was checked; the commit is stopped with the reason in the usual report shape.
    printReport(stageFailure(root, SNAPSHOT_STAGE, error), options);
    return 1;
  }
}

// A git or file error while finding the apps is reported like a failing step, not as a crash that leaves `--json` empty.
async function discovered(roots: Roots, options: CliOptions): Promise<Discovery | null> {
  try {
    return await discoverApps(roots.apps);
  } catch (error) {
    printReport(stageFailure(roots.repo, DISCOVERY_STAGE, error), options);
    return null;
  }
}

async function checkAndReport(roots: Roots, options: CliOptions): Promise<number> {
  const discovery = await discovered(roots, options);
  if (!discovery) return 1;
  checkAppName(
    options.only,
    discovery.apps.map((app) => app.name),
  );
  const report = await runChecks(roots, discovery, options);
  printReport(report, options);
  return hasFailure(report) ? 1 : 0;
}

function printReport(report: Report, options: CliOptions): void {
  process.stdout.write(options.isJson ? `${JSON.stringify(report)}\n` : formatReport(report, options.isQuiet));
}

try {
  process.exitCode = await main();
} catch (error) {
  if (!(error instanceof UsageError)) throw error;
  process.stderr.write(`${error.message}\n${USAGE}\n`);
  process.exitCode = USAGE_EXIT_CODE;
}
