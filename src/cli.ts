#!/usr/bin/env bun
import { discoverApps } from './apps/discover-apps';
import { checkAppName, parseOptions, UsageError } from './cli-options';
import { checkCommitMessage } from './commit-msg';
import { formatReport } from './report/print-report';
import { hasFailure, runChecks } from './run-checks';

const USAGE = 'kullanım: sheriff [uygulama] [--json] [--quiet] | sheriff commit-msg <dosya>';
const COMMIT_MSG = 'commit-msg';
const USAGE_EXIT_CODE = 2;

async function commitMsg(args: string[]): Promise<number> {
  const [file, ...rest] = args;
  if (!file || rest.length > 0) throw new UsageError('commit-msg tek bir mesaj dosyası alır');
  const findings = await checkCommitMessage(file);
  for (const finding of findings) process.stderr.write(`✗ ${finding.text}\n`);
  return findings.length > 0 ? 1 : 0;
}

async function main(): Promise<number> {
  const [command, ...rest] = process.argv.slice(2);
  if (command === COMMIT_MSG) return commitMsg(rest);
  const options = parseOptions(process.argv.slice(2));
  const root = process.cwd();
  const discovery = await discoverApps(root);
  checkAppName(
    options.only,
    discovery.apps.map((app) => app.name),
  );
  const report = await runChecks(root, discovery, options.only, options.isJson);
  process.stdout.write(options.isJson ? `${JSON.stringify(report)}\n` : formatReport(report, options.isQuiet));
  return hasFailure(report) ? 1 : 0;
}

try {
  process.exitCode = await main();
} catch (error) {
  if (!(error instanceof UsageError)) throw error;
  process.stderr.write(`${error.message}\n${USAGE}\n`);
  process.exitCode = USAGE_EXIT_CODE;
}
