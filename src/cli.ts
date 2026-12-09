#!/usr/bin/env bun
import { parseOptions } from './cli-options';
import { formatReport } from './report/print-report';
import { hasFailure, runChecks } from './run-checks';

const options = parseOptions(process.argv.slice(2));
const report = await runChecks(process.cwd(), options.only, options.isJson);
process.stdout.write(options.isJson ? `${JSON.stringify(report)}\n` : formatReport(report, options.isQuiet));
process.exitCode = hasFailure(report) ? 1 : 0;
