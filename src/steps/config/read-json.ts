import { existsSync } from 'node:fs';
import { isRecord, parseJsoncChecked, type JsonValue } from '#src/source/parse-jsonc';
import { readText } from '#src/source/read-text';

export type JsonObject = { [key: string]: JsonValue };

// Either the object, or why there is none: a missing file and a broken one need different fixes.
export async function readConfigObject(path: string): Promise<JsonObject | string> {
  if (!existsSync(path)) return 'yok';
  const { value, error } = parseJsoncChecked(await readText(path));
  if (error !== null) return `bozuk JSON: ${error}`;
  return isRecord(value) ? value : 'JSON nesnesi değil';
}

export async function readJsonObject(path: string): Promise<JsonObject | null> {
  const config = await readConfigObject(path);
  return typeof config === 'string' ? null : config;
}
