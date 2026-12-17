import { existsSync } from 'node:fs';
import { join } from 'node:path';
import { PROJECT_CONFIG_FILE } from '#src/source/known-names';
import { isRecord, parseFileChecked, type JsonValue } from '#src/source/parse-jsonc';
import { readText } from '#src/source/read-text';
import type { Finding, LintException } from '#src/types';

const LINT_EXCEPTIONS = 'lintExceptions';
const KNOWN_KEYS = new Set(['$schema', 'apps', 'ignore', 'externalNames', LINT_EXCEPTIONS]);
const LIST_KEYS = ['apps', 'ignore', 'externalNames'];
const EXCEPTION_KEYS = new Set(['app', 'rule', 'files', 'reason']);
const EXCEPTION_SHAPE = `${LINT_EXCEPTIONS} her öğesi { "app": "…", "rule": "…", "files": ["…"], "reason": "…" } olmalı`;

// Generated code follows its generator's conventions, not ours.
export const GENERATED_IGNORE = ['**/gql/**', '**/*.gen.ts', '**/*.d.ts'];

// An exception as sheriff.json writes it: which app it belongs to, and what it lets off.
type ListedException = LintException & { app: string };

// `ignore` holds sheriff.json's own patterns; each app adds the generated-code ones.
export type ProjectConfig = { apps: string[] | null; ignore: string[]; externalNames: string[]; lintExceptions: ListedException[]; problems: Finding[] };

const EMPTY: Omit<ProjectConfig, 'problems'> = { apps: null, ignore: [], externalNames: [], lintExceptions: [] };

function isStringList(value: JsonValue | undefined): value is string[] {
  return Array.isArray(value) && value.every((item) => typeof item === 'string');
}

function problem(text: string): Finding {
  return { file: PROJECT_CONFIG_FILE, text };
}

function shapeProblems(config: Record<string, JsonValue>): Finding[] {
  const unknown = Object.keys(config).filter((key) => !KNOWN_KEYS.has(key));
  const malformed = LIST_KEYS.filter((key) => config[key] !== undefined && !isStringList(config[key]));
  return [...unknown.map((key) => problem(`bilinmeyen anahtar: ${key}`)), ...malformed.map((key) => problem(`${key} metin listesi olmalı`))];
}

function isText(value: JsonValue | undefined): value is string {
  return typeof value === 'string' && value.trim() !== '';
}

// A reason is required: an exception nobody can explain is a rule turned off.
function listedException(entry: JsonValue): ListedException | null {
  if (!isRecord(entry) || !isText(entry['app']) || !isText(entry['rule']) || !isText(entry['reason'])) return null;
  const files = entry['files'];
  if (!isStringList(files) || files.length === 0 || Object.keys(entry).some((key) => !EXCEPTION_KEYS.has(key))) return null;
  return { app: entry['app'], rule: entry['rule'], files, reason: entry['reason'] };
}

function lintExceptionsOf(value: JsonValue | undefined): { exceptions: ListedException[]; problems: Finding[] } {
  if (value === undefined) return { exceptions: [], problems: [] };
  const entries = Array.isArray(value) ? value : [value];
  const exceptions = entries.map(listedException);
  const isMalformed = !Array.isArray(value) || exceptions.includes(null);
  return { exceptions: exceptions.filter((exception) => exception !== null), problems: isMalformed ? [problem(EXCEPTION_SHAPE)] : [] };
}

// oxlint, Prettier and sheriff read these differently (Prettier alone has no braces, sheriff no order for negation), so the local tools and the referee would check different files.
const UNSHARED_SYNTAX: [RegExp, string][] = [
  [/^!/, 'olumsuzlama (!)'],
  [/[{}]/, 'süslü parantez'],
  [/^#/, 'başta # (yorum)'],
  // A plain string: bun leaves the non-ASCII letters of a String.raw template as escapes.
  [/\\/, 'kaçış (\\)'],
  // gitignore drops an unescaped trailing space, the referee would keep it.
  [/\s$/, 'sonda boşluk'],
];

function ignoreOf(value: JsonValue | undefined): { ignore: string[]; problems: Finding[] } {
  const patterns = isStringList(value) ? value : [];
  const kinds = patterns.map((pattern) => UNSHARED_SYNTAX.find(([syntax]) => syntax.test(pattern))?.[1] ?? null);
  return {
    ignore: patterns.filter((_pattern, index) => kinds[index] === null),
    problems: patterns.flatMap((pattern, index) =>
      kinds[index] ? [problem(`ignore deseni desteklenmiyor: ${pattern} (${kinds[index]}; oxlint, Prettier ve sheriff aynı okumuyor)`)] : [],
    ),
  };
}

// A typo in sheriff.json would otherwise quietly fall back to defaults and check less than intended.
export async function readProjectConfig(root: string): Promise<ProjectConfig> {
  const path = join(root, PROJECT_CONFIG_FILE);
  if (!existsSync(path)) return { ...EMPTY, problems: [] };
  const { value, error } = parseFileChecked(path, await readText(path));
  if (error !== null || !isRecord(value)) return { ...EMPTY, problems: [problem(`okunamıyor: ${error ?? 'nesne değil'}`)] };
  const apps = isStringList(value['apps']) ? value['apps'] : null;
  const { ignore, problems: ignoreProblems } = ignoreOf(value['ignore']);
  const externalNames = isStringList(value['externalNames']) ? value['externalNames'] : [];
  const lint = lintExceptionsOf(value[LINT_EXCEPTIONS]);
  return { apps, ignore, externalNames, lintExceptions: lint.exceptions, problems: [...shapeProblems(value), ...ignoreProblems, ...lint.problems] };
}
