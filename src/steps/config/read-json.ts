import { existsSync } from 'node:fs';
import { readFile } from 'node:fs/promises';
import { isRecord, parseJsonc, type JsonValue } from '#src/source/parse-jsonc';

export type JsonObject = { [key: string]: JsonValue };

export async function readJsonObject(path: string): Promise<JsonObject | null> {
  if (!existsSync(path)) return null;
  const value = parseJsonc(await readFile(path, 'utf8'));
  return isRecord(value) ? value : null;
}
