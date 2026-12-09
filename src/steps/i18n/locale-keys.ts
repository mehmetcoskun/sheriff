import { readdir, readFile } from 'node:fs/promises';
import { basename, join } from 'node:path';
import { isRecord, parseJsonc, type JsonValue } from '#src/source/parse-jsonc';

const JSON_FILE = /\.json$/;

function flatten(messages: JsonValue, prefix: string): string[] {
  if (!isRecord(messages)) return prefix ? [prefix] : [];
  return Object.entries(messages).flatMap(([key, value]) => flatten(value, prefix ? `${prefix}.${key}` : key));
}

// One file per language (`en.json`) or one folder per language with a file per screen (`tr/cafe.json` → `cafe.*`).
export async function localeKeys(localesDir: string): Promise<Map<string, string[]>> {
  const files = (await readdir(localesDir, { recursive: true })).filter((file) => JSON_FILE.test(file)).sort();
  const byLanguage = new Map<string, string[]>();
  for (const file of files) {
    const messages = parseJsonc(await readFile(join(localesDir, file), 'utf8'));
    const [first = '', ...rest] = file.replace(JSON_FILE, '').split('/');
    const isPerScreen = rest.length > 0;
    const language = isPerScreen ? first : basename(first);
    const keys = flatten(messages, isPerScreen ? rest.join('.') : '');
    byLanguage.set(language, [...(byLanguage.get(language) ?? []), ...keys]);
  }
  return byLanguage;
}
