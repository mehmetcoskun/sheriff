import { readFile } from 'node:fs/promises';
import { basename, dirname, join, normalize } from 'node:path';
import { isRecord, parseJsoncChecked, type JsonValue } from '#src/source/parse-jsonc';
import { TEST_CODE_FILE } from '#src/source/test-files';
import type { Finding } from '#src/types';
import { jsonLines } from './json-lines';
import { scriptMessages, type TranslationImport } from './locale-script';

const JSON_FILE = /\.json$/;
const SCRIPT_FILE = /\.[cm]?[jt]sx?$/;
const DECLARATION_FILE = /\.d\.[cm]?ts$/;
const TRANSLATION_FILE = /\.(json|[cm]?[jt]sx?)$/;
const RELATIVE = /^\.\.?\//;
// `tr/index.ts` holds the language's keys at the root, as a module's index stands for its folder.
const INDEX = 'index';
const LANGUAGE_NAMES = new Intl.DisplayNames(['en'], { type: 'language', fallback: 'code' });

// Where a key is written: the translation file and its line there.
export type KeySite = { file: string; line: number };
// The keys of one language, each where it is written.
export type LanguageKeys = { keys: Map<string, KeySite> };
export type LocaleKeys = { languages: Map<string, LanguageKeys>; problems: Finding[] };

function flatten(messages: JsonValue, prefix: string): string[] {
  if (!isRecord(messages)) return prefix ? [prefix] : [];
  return Object.entries(messages).flatMap(([key, value]) => flatten(value, prefix ? `${prefix}.${key}` : key));
}

// The one place a file or folder name becomes a language: `en_US` is the tag `en-US`; null when it is no valid tag.
function languageTag(name: string): string | null {
  try {
    return Intl.getCanonicalLocales(name.replaceAll('_', '-'))[0] ?? null;
  } catch {
    return null;
  }
}

// A script in a language folder or named after a language (`tr.ts`, `en_US.ts`); `load.ts` beside them is a helper, not a translation.
function isLanguage(name: string): boolean {
  try {
    const tag = languageTag(name);
    return tag !== null && LANGUAGE_NAMES.of(tag) !== tag;
  } catch {
    return false;
  }
}

function isTranslationFile(file: string): boolean {
  if (JSON_FILE.test(file)) return true;
  const [first = ''] = file.replace(TRANSLATION_FILE, '').split('/');
  const isPlaced = isLanguage(first);
  return isPlaced && SCRIPT_FILE.test(file) && !DECLARATION_FILE.test(file) && !TEST_CODE_FILE.test(file);
}

// Which inventory translation file an import of one translation file loads, by its name.
function translationImports(file: string, files: string[]): TranslationImport {
  return (request) => {
    if (!RELATIVE.test(request)) return null;
    const target = normalize(join(dirname(file), request));
    const found = files.find((candidate) => candidate === target || candidate.replace(TRANSLATION_FILE, '') === target);
    return found ? basename(found).replace(TRANSLATION_FILE, '') : null;
  };
}

type FileResult = { messages: JsonValue; lines: Map<string, number> } | { problem: Finding } | null;

// JSON as it is; a script through its statically read default export, or nothing when it only gathers other files.
async function fileMessages(at: { folder: string; localesDir: string }, file: string, files: string[]): Promise<FileResult> {
  const shown = join(at.localesDir, file);
  const text = await readFile(join(at.folder, file), 'utf8');
  if (JSON_FILE.test(file)) {
    const parsed = parseJsoncChecked(text);
    return parsed.error === null
      ? { messages: parsed.value, lines: jsonLines(text) }
      : { problem: { file: shown, text: `çeviri dosyası ayrıştırılamıyor: ${parsed.error}` } };
  }
  const result = scriptMessages(file, text, translationImports(file, files));
  if ('messages' in result) return result;
  return 'problem' in result ? { problem: { file: shown, text: `çeviri dosyası statik okunamıyor: ${result.problem}` } } : null;
}

// Per language a file (`en.json`) or a folder of screens (`tr/cafe.json` → `cafe.*`), taken from the shared inventory so ignores apply.
export async function localeKeys(appDir: string, localesDir: string, inventory: string[]): Promise<LocaleKeys> {
  const folder = join(appDir, localesDir);
  const prefix = `${localesDir}/`;
  const files = inventory
    .filter((path) => path.startsWith(prefix))
    .map((path) => path.slice(prefix.length))
    .filter(isTranslationFile);
  const languages = new Map<string, LanguageKeys>();
  const problems: Finding[] = [];
  for (const file of files) {
    const result = await fileMessages({ folder, localesDir }, file, files);
    if (result === null) continue;
    if ('problem' in result) {
      problems.push(result.problem);
      continue;
    }
    const [first = '', ...rest] = file.replace(TRANSLATION_FILE, '').split('/');
    const language = languageTag(first);
    const shown = join(localesDir, file);
    if (language === null) {
      problems.push({ file: shown, text: `çeviri dosyasının adı geçerli bir dil etiketi değil: ${first}` });
      continue;
    }
    const screen = rest.filter((part, position) => !(part === INDEX && position === rest.length - 1)).join('.');
    const keys = languages.get(language)?.keys ?? new Map<string, KeySite>();
    languages.set(language, { keys });
    for (const key of flatten(result.messages, screen)) {
      const line = result.lines.get(screen ? key.slice(screen.length + 1) : key) ?? 1;
      if (!keys.has(key)) keys.set(key, { file: shown, line });
    }
  }
  return { languages, problems };
}
