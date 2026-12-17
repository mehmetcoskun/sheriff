import { canonical } from '#src/profile/canonical-json';
import { isGeneratedPattern, sheriffProfileOf } from '#src/profile/legacy-oxlint';
import { ENTITY_OVERRIDE, OFF, type JsonObject } from '#src/profile/oxlint-profile';
import { EXTENDS, IGNORE_PATTERNS, OVERRIDES, SCHEMA } from '#src/profile/setting-keys';
import { isRecord, type JsonValue } from '#src/source/parse-jsonc';

// Keys the generator writes as objects of named entries; an entry it does not write is a setting of the app's own.
const NAMED_ENTRIES = ['rules', 'categories', 'env', 'globals', 'settings'];
// Keys the generator writes as lists; an item it does not write is likewise the app's own.
const LISTED_ENTRIES = ['plugins', 'jsPlugins', OVERRIDES];
// A glob character not escaped with a backslash: such a file list is a pattern, which no exception writes.
const UNESCAPED_GLOB = /(^|[^\\])[*?[\]{}!]/;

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

// The generator's own exception override: named files only, one rule off; sheriff.json decides it, so sync rewrites it as the list changes.
function isExceptionOverride(item: JsonValue): boolean {
  if (!isRecord(item) || Object.keys(item).sort().join() !== 'files,rules') return false;
  const { files, rules } = item;
  const isNamed = Array.isArray(files) && files.length > 0 && files.every((file) => typeof file === 'string' && !UNESCAPED_GLOB.test(file));
  return isNamed && isRecord(rules) && Object.values(rules).length === 1 && Object.values(rules)[0] === OFF;
}

// Overrides the generator writes for some apps only: an exception's, and the ORM entity one; dropping either only turns a rule back on.
function isGeneratorOverride(item: JsonValue): boolean {
  return isExceptionOverride(item) || canonical(item) === canonical(ENTITY_OVERRIDE);
}

function listedLosses(key: string, current: JsonValue | undefined, generated: JsonValue | undefined): string[] {
  const own = new Set(listOf(generated).map(canonical));
  return listOf(current)
    .filter((item) => !own.has(canonical(item)) && !(key === OVERRIDES && isGeneratorOverride(item)))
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
    .map((pattern) => `${IGNORE_PATTERNS}: ${JSON.stringify(pattern)}; sheriff.json ignore'a taşınmalı`);
  return [...foreign, ...ignores, ...lostSettings(current, generated)];
}
