import { existsSync } from 'node:fs';
import { relative } from 'node:path';
import { isRecord, parseJsonc, type JsonValue } from '#src/source/parse-jsonc';
import { readText } from '#src/source/read-text';
import type { Finding } from '#src/types';

const FAILED = 'failed';
const PASSED = 'passed';
// Only an assertion that passed or failed was actually run; skipped, pending and todo ones were not.
const EXECUTED = new Set([PASSED, FAILED]);

// Vitest's json reporter and jest --json share this shape: one entry per test file with its assertions.
export type TestReport = { ran: string[]; skipped: string[]; failures: Finding[]; counts: TestCounts };
// How many tests ran and how they ended, counted from the assertions themselves so vitest and jest read alike.
type TestCounts = { passed: number; failed: number; skipped: number };

function listOf(value: JsonValue | undefined): JsonValue[] {
  return Array.isArray(value) ? value : [];
}

function textOf(value: JsonValue | undefined): string {
  return typeof value === 'string' ? value : '';
}

// The line a runner gives for a test (vitest's `location`, jest's `--testLocationInResults`).
function lineOf(location: JsonValue | undefined): number | undefined {
  const line = isRecord(location) ? location['line'] : undefined;
  return typeof line === 'number' ? line : undefined;
}

function fileFailures(file: string, result: Record<string, JsonValue>): Finding[] {
  const failed = listOf(result['assertionResults']).filter((assertion) => isRecord(assertion) && assertion['status'] === FAILED);
  const seen = new Map<string, number>();
  const assertions = failed.flatMap((assertion) => {
    if (!isRecord(assertion)) return [];
    const [message = ''] = listOf(assertion['failureMessages']).map(textOf);
    const text = `${textOf(assertion['fullName'])}: ${message.split('\n')[0] ?? ''}`;
    // Two tests may share a name and a message; each is a failure of its own, told apart by where it stands or by its order in the file.
    const nth = (seen.get(text) ?? 0) + 1;
    seen.set(text, nth);
    const line = lineOf(assertion['location']);
    const where = line === undefined && nth > 1 ? ` (#${String(nth)})` : '';
    return [{ file, ...(line === undefined ? {} : { line }), text: `${text}${where}` }];
  });
  // A file that fails to load has no assertions, only a message of its own.
  if (assertions.length === 0 && result['status'] === FAILED) return [{ file, text: textOf(result['message']).split('\n')[0] ?? 'test dosyası çalışmadı' }];
  return assertions;
}

// A file that failed to load ran as far as it could; a file whose every test was skipped checked nothing.
function executedAny(result: Record<string, JsonValue>): boolean {
  if (result['status'] === FAILED) return true;
  return listOf(result['assertionResults']).some((assertion) => isRecord(assertion) && EXECUTED.has(textOf(assertion['status'])));
}

export async function readTestReport(path: string, appDir: string): Promise<TestReport | null> {
  if (!existsSync(path)) return null;
  const report = parseJsonc(await readText(path));
  if (!isRecord(report)) return null;
  const results = listOf(report['testResults']).filter(isRecord);
  const nameOf = (result: Record<string, JsonValue>): string => relative(appDir, textOf(result['name']));
  const failures = results.flatMap((result) => fileFailures(nameOf(result), result));
  const statuses = results.flatMap((result) => listOf(result['assertionResults']).map((assertion) => (isRecord(assertion) ? textOf(assertion['status']) : '')));
  const count = (wanted: (status: string) => boolean): number => statuses.filter(wanted).length;
  const counts = {
    passed: count((status) => status === PASSED),
    failed: count((status) => status === FAILED),
    skipped: count((status) => !EXECUTED.has(status)),
  };
  return { ran: results.map(nameOf), skipped: results.filter((result) => !executedAny(result)).map(nameOf), failures, counts };
}
