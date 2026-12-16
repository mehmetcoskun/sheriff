import { readdir, readFile } from 'node:fs/promises';
import { basename, join } from 'node:path';
import { isRecord, parseJsonc, type JsonValue } from '#src/source/parse-jsonc';
import { TEST_CODE_FILE } from '#src/source/test-files';
import type { Finding } from '#src/types';
import { scriptMessages } from './locale-script';

const JSON_FILE = /\.json$/;
const SCRIPT_FILE = /\.[cm]?[jt]sx?$/;
const DECLARATION_FILE = /\.d\.[cm]?ts$/;
const TRANSLATION_FILE = /\.(json|[cm]?[jt]sx?)$/;

export type LocaleKeys = { byLanguage: Map<string, string[]>; problems: Finding[] };

function flatten(messages: JsonValue, prefix: string): string[] {
  if (!isRecord(messages)) return prefix ? [prefix] : [];
  return Object.entries(messages).flatMap(([key, value]) => flatten(value, prefix ? `${prefix}.${key}` : key));
}

function isTranslationFile(file: string): boolean {
  if (JSON_FILE.test(file)) return true;
  return SCRIPT_FILE.test(file) && !DECLARATION_FILE.test(file) && !TEST_CODE_FILE.test(file);
}

// JSON as it is; a script through its statically read default export, or nothing when it only gathers other files.
async function fileMessages(path: string, shown: string): Promise<{ messages: JsonValue } | { problem: Finding } | null> {
  const text = await readFile(path, 'utf8');
  if (JSON_FILE.test(path)) return { messages: parseJsonc(text) };
  const result = scriptMessages(path, text);
  if ('messages' in result) return result;
  return 'problem' in result ? { problem: { file: shown, text: `çeviri dosyası statik okunamıyor: ${result.problem}` } } : null;
}

// One file per language (`en.json`, `en.ts`) or one folder per language with a file per screen (`tr/cafe.json` → `cafe.*`).
export async function localeKeys(appDir: string, localesDir: string): Promise<LocaleKeys> {
  const folder = join(appDir, localesDir);
  const files = (await readdir(folder, { recursive: true })).filter(isTranslationFile).sort();
  const byLanguage = new Map<string, string[]>();
  const problems: Finding[] = [];
  for (const file of files) {
    const result = await fileMessages(join(folder, file), join(localesDir, file));
    if (result === null) continue;
    if ('problem' in result) {
      problems.push(result.problem);
      continue;
    }
    const [first = '', ...rest] = file.replace(TRANSLATION_FILE, '').split('/');
    const isPerScreen = rest.length > 0;
    const language = isPerScreen ? first : basename(first);
    byLanguage.set(language, [...(byLanguage.get(language) ?? []), ...flatten(result.messages, isPerScreen ? rest.join('.') : '')]);
  }
  return { byLanguage, problems };
}
