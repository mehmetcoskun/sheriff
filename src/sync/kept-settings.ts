import { isGeneratedPattern, sheriffProfileOf } from '#src/profile/legacy-oxlint';
import type { JsonObject } from '#src/profile/oxlint-profile';
import { isRecord, type JsonValue } from '#src/source/parse-jsonc';

// Keys the generator writes as objects of named entries; an entry it does not write is a setting of the app's own.
const NAMED_ENTRIES = ['rules', 'categories', 'env', 'globals', 'settings'];
// Keys the generator writes as lists; an item it does not write is likewise the app's own.
const LISTED_ENTRIES = ['plugins', 'jsPlugins', 'overrides'];
const SCHEMA = '$schema';
const EXTENDS = 'extends';
const IGNORE_PATTERNS = 'ignorePatterns';

function canonical(value: JsonValue | undefined): string {
  if (Array.isArray(value)) return `[${value.map(canonical).join(',')}]`;
  if (!isRecord(value)) return JSON.stringify(value ?? null);
  return `{${Object.keys(value)
    .sort()
    .map((key) => `${JSON.stringify(key)}:${canonical(value[key])}`)
    .join(',')}}`;
}

function listOf(value: JsonValue | undefined): JsonValue[] {
  if (Array.isArray(value)) return value;
  return value === undefined ? [] : [value];
}

function namedLosses(key: string, current: JsonValue | undefined, generated: JsonValue | undefined): string[] {
  if (!isRecord(current)) return [];
  const own = isRecord(generated) ? generated : {};
  return Object.keys(current)
    .filter((name) => !(name in own))
    .map((name) => `${key}.${name} = ${JSON.stringify(current[name])}`);
}

function listedLosses(key: string, current: JsonValue | undefined, generated: JsonValue | undefined): string[] {
  const own = new Set(listOf(generated).map(canonical));
  return listOf(current)
    .filter((item) => !own.has(canonical(item)))
    .map((item) => `${key}: ${JSON.stringify(item)}`);
}

// What regenerating a settings file would lose: the app's own entries the generator never writes. Values of entries it does write are its own to set.
export function lostSettings(current: JsonObject, generated: JsonObject): string[] {
  const own = Object.keys(current).filter((key) => key !== SCHEMA && key !== EXTENDS && key !== IGNORE_PATTERNS);
  return own.flatMap((key) => {
    if (NAMED_ENTRIES.includes(key)) return namedLosses(key, current[key], generated[key]);
    if (LISTED_ENTRIES.includes(key)) return listedLosses(key, current[key], generated[key]);
    return key in generated ? [] : [`${key} = ${JSON.stringify(current[key])}`];
  });
}

// The old layout extended a sheriff profile and listed generated code to skip; anything else in `extends` or the ignore list was the app's own choice.
export async function lostOxlintSettings(current: JsonObject, generated: JsonObject, configDir: string): Promise<string[]> {
  const extended = listOf(current[EXTENDS]);
  const profiles = await Promise.all(extended.map(async (entry) => (typeof entry === 'string' ? sheriffProfileOf(configDir, entry) : null)));
  const foreign = extended.filter((_entry, index) => profiles[index] === null).map((entry) => `${EXTENDS}: ${JSON.stringify(entry)}`);
  const generatedIgnores = new Set(listOf(generated[IGNORE_PATTERNS]));
  const ignores = listOf(current[IGNORE_PATTERNS])
    .filter((pattern) => !generatedIgnores.has(pattern) && !(typeof pattern === 'string' && isGeneratedPattern(pattern)))
    .map((pattern) => `${IGNORE_PATTERNS}: ${JSON.stringify(pattern)}`);
  return [...foreign, ...ignores, ...lostSettings(current, generated)];
}
