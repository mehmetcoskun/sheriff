import { existsSync } from 'node:fs';
import { readFile } from 'node:fs/promises';
import { relative } from 'node:path';
import { isRecord, parseJsonc, type JsonValue } from '#src/source/parse-jsonc';
import type { Finding } from '#src/types';

const FAILED = 'failed';

// Vitest's json reporter and jest --json share this shape: one entry per test file with its assertions.
export type TestReport = { ran: string[]; failures: Finding[] };

function listOf(value: JsonValue | undefined): JsonValue[] {
  return Array.isArray(value) ? value : [];
}

function textOf(value: JsonValue | undefined): string {
  return typeof value === 'string' ? value : '';
}

function fileFailures(file: string, result: Record<string, JsonValue>): Finding[] {
  const failed = listOf(result['assertionResults']).filter((assertion) => isRecord(assertion) && assertion['status'] === FAILED);
  const assertions = failed.flatMap((assertion) => {
    if (!isRecord(assertion)) return [];
    const [message = ''] = listOf(assertion['failureMessages']).map(textOf);
    return [{ file, text: `${textOf(assertion['fullName'])}: ${message.split('\n')[0] ?? ''}` }];
  });
  // A file that fails to load has no assertions, only a message of its own.
  if (assertions.length === 0 && result['status'] === FAILED) return [{ file, text: textOf(result['message']).split('\n')[0] ?? 'test dosyası çalışmadı' }];
  return assertions;
}

export async function readTestReport(path: string, appDir: string): Promise<TestReport | null> {
  if (!existsSync(path)) return null;
  const report = parseJsonc(await readFile(path, 'utf8'));
  if (!isRecord(report)) return null;
  const results = listOf(report['testResults']).filter(isRecord);
  const ran = results.map((result) => relative(appDir, textOf(result['name'])));
  const failures = results.flatMap((result) => fileFailures(relative(appDir, textOf(result['name'])), result));
  return { ran, failures };
}
