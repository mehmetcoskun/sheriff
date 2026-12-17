import { rm } from 'node:fs/promises';
import { FORMAT_OPTION, LINTED_FILE, OXLINT_BIN } from '#src/source/known-names';
import { packageBin } from '#src/source/package-bin';
import { isRecord, parseJsoncChecked, type JsonValue } from '#src/source/parse-jsonc';
import { projectFiles } from '#src/source/project-files';
import { runCommand } from '#src/source/run-command';
import { scratchDir } from '#src/source/scratch-dir';
import type { App, LintException } from '#src/types';
import type { JsonObject } from './oxlint-profile';

// These carry the "clean code" rules every project shares; no app turns them down, not even for one file.
const CORE_RULES = [
  'typescript/no-explicit-any',
  'typescript/no-non-null-assertion',
  'typescript/consistent-type-assertions',
  'eslint/no-nested-ternary',
  'eslint/max-lines',
  'eslint/max-lines-per-function',
  'eslint/complexity',
  'eslint/max-depth',
  'import/no-cycle',
  'unicorn/filename-case',
  'typescript/ban-ts-comment',
  // Hook call order is React's own contract: a conditional hook breaks every render after it, whatever the file.
  'react/rules-of-hooks',
  // Sheriff checks these itself with the AST; an oxlint setting would only hide that they moved.
  'eslint/max-params',
  'eslint/id-length',
  'eslint/no-magic-numbers',
];
// Compared by the name after the plugin as well, so no spelling of a core rule (`no-explicit-any`, `@typescript-eslint/…`) gets through.
const CORE_NAMES = new Set(CORE_RULES.map((rule) => rule.split('/').at(-1)));
// React Compiler runs only through one of these packages; without them the rule warns about a compiler the app does not use.
const COMPILER_PACKAGES = ['babel-plugin-react-compiler', 'react-compiler-runtime'];
const INCOMPATIBLE_LIBRARY = 'react/incompatible-library';
const ALWAYS_ON_PLUGIN = 'eslint';
const OFF = new Set(['off', 'allow', 0, '0']);
const OXLINT_RULE_URL = /\/rules\/(\w+)\/([\w-]+)\.html$/;
const GLOB_CHARACTER = /[*?[\]{}!\\]/g;

type KnownRule = { name: string; category: string };

// What an exception is checked against: the rules the profile turns on, the files sheriff checks, and the app's packages.
export type ExceptionFacts = { activeRules: Set<string>; files: Set<string>; dependencies: string[] };

// oxlint lists its rules by scope; the setting spells the scope with dashes (`jsx_a11y` is `jsx-a11y`).
function settingName(scope: string, value: string): string {
  return `${scope.replaceAll('_', '-')}/${value}`;
}

// The rule a diagnostic belongs to, read from its documentation link, which carries the same scope and name as the rule list.
export function diagnosticRule(url: string): string | null {
  const match = OXLINT_RULE_URL.exec(url);
  return match?.[1] && match[2] ? settingName(match[1], match[2]) : null;
}

let knownRules: Promise<KnownRule[]> | null = null;

async function readKnownRules(): Promise<KnownRule[]> {
  // Even with --rules oxlint walks its working folder: under a git-ignored node_modules it finds no files and stops, in the temp folder it reads everything; an empty folder of its own answers at once.
  const dir = await scratchDir('sheriff-rules-');
  const { code, stdout, output } = await runCommand([packageBin('oxlint', OXLINT_BIN), '--rules', FORMAT_OPTION, 'json'], dir).finally(() =>
    rm(dir, { recursive: true, force: true }),
  );
  const { value, error } = parseJsoncChecked(stdout);
  if (code !== 0 || error !== null || !Array.isArray(value)) throw new Error(`oxlint kural listesi okunamadı: ${output.trim()}`);
  return value.filter(isRecord).flatMap((rule) => {
    const { scope, value: name, category } = rule;
    return typeof scope === 'string' && typeof name === 'string' && typeof category === 'string' ? [{ name: settingName(scope, name), category }] : [];
  });
}

function isOff(value: JsonValue | undefined): boolean {
  const [severity] = Array.isArray(value) ? value : [value];
  return typeof severity === 'string' || typeof severity === 'number' ? OFF.has(severity) : false;
}

function recordOf(value: JsonValue | undefined): JsonObject {
  return isRecord(value) ? value : {};
}

// Every rule the profile turns on somewhere: through a category for its plugins, or by name at the top or in an override.
async function activeRules(profile: JsonObject): Promise<Set<string>> {
  knownRules ??= readKnownRules();
  const rules = await knownRules;
  const plugins = new Set([ALWAYS_ON_PLUGIN, ...(Array.isArray(profile['plugins']) ? profile['plugins'] : [])]);
  const categories = Object.entries(recordOf(profile['categories'])).filter(([, severity]) => !isOff(severity));
  const own = recordOf(profile['rules']);
  const fromCategories = rules.filter(
    (rule) => categories.some(([category]) => category === rule.category) && plugins.has(rule.name.split('/')[0] ?? '') && !isOff(own[rule.name]),
  );
  const overrides = Array.isArray(profile['overrides']) ? profile['overrides'] : [];
  const named = [own, ...overrides.map((override) => recordOf(isRecord(override) ? override['rules'] : undefined))].flatMap((set) =>
    Object.entries(set)
      .filter(([, value]) => !isOff(value))
      .map(([name]) => name),
  );
  return new Set([...fromCategories.map((rule) => rule.name), ...named]);
}

export async function exceptionFacts(app: App, profile: JsonObject): Promise<ExceptionFacts> {
  return { activeRules: await activeRules(profile), files: new Set(await projectFiles(app)), dependencies: app.dependencies };
}

export function isCoreRule(rule: string): boolean {
  return CORE_NAMES.has(rule.split('/').at(-1));
}

function ruleProblems(rule: string, facts: ExceptionFacts): string[] {
  if (isCoreRule(rule)) return [`çekirdek kural istisna olamaz: ${rule}`];
  if (!facts.activeRules.has(rule)) return [`istisna kuralı profilde açık değil ya da oxlint'in yazımında değil (eklenti/ad): ${rule}`];
  const compiler = COMPILER_PACKAGES.find((name) => facts.dependencies.includes(name));
  return rule === INCOMPATIBLE_LIBRARY && compiler ? [`React Compiler kurulu (${compiler}); ${INCOMPATIBLE_LIBRARY} istisnası verilmez`] : [];
}

// Why an exception cannot stand. The same answer decides the profile, the config step and sync, so an exception that fails here never turns a rule off anywhere.
export function exceptionProblems(exception: LintException, facts: ExceptionFacts): string[] {
  const files = exception.files.flatMap((file) => {
    if (!facts.files.has(file)) return [`istisna dosyası uygulamanın denetlenen dosyalarından biri değil: ${file}`];
    return LINTED_FILE.test(file) ? [] : [`istisna dosyası lint edilmiyor (yalnız JS/TS/Astro): ${file}`];
  });
  return [...ruleProblems(exception.rule, facts), ...files];
}

// The setting reads `files` as globs; an exception names real files, so `[id]` in a route folder must match itself only.
export function escapedPath(file: string): string {
  return file.replaceAll(GLOB_CHARACTER, (character) => `\\${character}`);
}
