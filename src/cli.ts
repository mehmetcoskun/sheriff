#!/usr/bin/env bun
import { discoverApps } from './apps/discover-apps';
import { checkAppName, parseOptions, UsageError } from './cli-options';
import { formatReport } from './report/print-report';
import { hasFailure, runChecks } from './run-checks';

const USAGE = 'kullanım: sheriff [uygulama] [--json] [--quiet]';
const USAGE_EXIT_CODE = 2;

async function main(): Promise<number> {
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
