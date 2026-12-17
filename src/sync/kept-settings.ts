import { canonical } from '#src/profile/canonical-json';
import { isGeneratedPattern, LEGACY_ROUTE_OVERRIDE, sheriffProfileOf } from '#src/profile/legacy-oxlint';
import { isCoreRule } from '#src/profile/lint-exceptions';
import { ENTITY_OVERRIDE, OFF, type JsonObject } from '#src/profile/oxlint-profile';
import { GENERATED_ASTRO_OVERRIDES, GENERATED_PLUGINS, GENERATED_TAILWIND_KEYS } from '#src/profile/prettier-profile';
import { EXTENDS, IGNORE_PATTERNS, OVERRIDES, PLUGINS, RULES, SCHEMA } from '#src/profile/setting-keys';
import { isRecord, oneOrMany, type JsonValue } from '#src/source/parse-jsonc';

// Keys the generator writes as objects of named entries; an entry it does not write is a setting of the app's own.
const NAMED_ENTRIES = [RULES, 'categories', 'env', 'globals', 'settings'];
// Keys the generator writes as lists; an item it does not write is likewise the app's own.
const LISTED_ENTRIES = [PLUGINS, 'jsPlugins', OVERRIDES];
// A glob character not escaped with a backslash: such a file list is a pattern, which no exception writes.
const UNESCAPED_GLOB = /(^|[^\\])[*?[\]{}!]/;

// A rule the app turned off everywhere has one place left: a file exception with its reason.
const RULE_OFF_HINT = "; uygulamanın tamamında kural kapatılmaz, gerekçeli dosya istisnası olarak sheriff.json#lintExceptions'a taşınmalı";
const CORE_OFF_HINT = '; çekirdek kural kapatılamaz ve istisna olamaz, yerel ayardan sil';

function offHint(key: string, name: string, value: JsonValue | undefined): string {
  if (key !== RULES || value !== OFF) return '';
  return isCoreRule(name) ? CORE_OFF_HINT : RULE_OFF_HINT;
}

function namedLosses(key: string, current: JsonValue | undefined, generated: JsonValue | undefined): string[] {
  if (!isRecord(current)) return [];
  const own = isRecord(generated) ? generated : {};
  return Object.keys(current)
    .filter((name) => !(name in own))
    .map((name) => `${key}.${name} = ${JSON.stringify(current[name])}${offHint(key, name, current[name])}`);
}

// The generator's own exception override: named files only, one rule off; sheriff.json decides it, so sync rewrites it as the list changes.
function isExceptionOverride(item: JsonValue): boolean {
  if (!isRecord(item) || Object.keys(item).sort().join() !== 'files,rules') return false;
  const { files, rules } = item;
  const isNamed = Array.isArray(files) && files.length > 0 && files.every((file) => typeof file === 'string' && !UNESCAPED_GLOB.test(file));
  return isNamed && isRecord(rules) && Object.values(rules).length === 1 && Object.values(rules)[0] === OFF;
}

// Overrides the generator writes for some apps only, or wrote before: the ORM entity one, the old router one and the Astro parser one; dropping any only turns a rule back on or changes the parser to the profile's.
function isFixedOverride(item: JsonValue): boolean {
  return [ENTITY_OVERRIDE, LEGACY_ROUTE_OVERRIDE, ...GENERATED_ASTRO_OVERRIDES].some((override) => canonical(item) === canonical(override));
}

// An exception override compared by its rule and file set, so a reordered list is still the same exception.
function exceptionKey(item: JsonValue): string {
  if (!isRecord(item)) return '';
  const files = Array.isArray(item['files']) ? item['files'].map(String).sort() : [];
  return `${Object.keys(isRecord(item['rules']) ? item['rules'] : {}).join()}\u0000${files.join('\u0000')}`;
}

// An exception-shaped override that today's sheriff.json does not produce may be the app's own; sync never drops it unseen.
function exceptionLoss(item: JsonValue): string {
  const rules = isRecord(item) && isRecord(item['rules']) ? item['rules'] : {};
  const files = isRecord(item) && Array.isArray(item['files']) ? item['files'].map(String) : [];
  const [rule = ''] = Object.keys(rules);
  if (isCoreRule(rule)) return `çekirdek kuralı kapatan override: ${rule} (${files.join(', ')}); çekirdek kural istisna olamaz, yerel ayardan sil`;
  return `sheriff.json'ın üretmediği istisna override'ı: ${rule} (${files.join(', ')}); korunacaksa gerekçesiyle sheriff.json#lintExceptions'a taşı, bilerek kaldırıldıysa yerel ayardan sil`;
}

function listedLosses(key: string, current: JsonValue | undefined, generated: JsonValue | undefined): string[] {
  const own = new Set(oneOrMany(generated).map(canonical));
  const produced = new Set(oneOrMany(generated).filter(isExceptionOverride).map(exceptionKey));
  return oneOrMany(current).flatMap((item) => {
    if (own.has(canonical(item)) || (key === PLUGINS && typeof item === 'string' && GENERATED_PLUGINS.has(item))) return [];
    if (key !== OVERRIDES) return [`${key}: ${JSON.stringify(item)}`];
    if (isFixedOverride(item)) return [];
    if (!isExceptionOverride(item)) return [`${key}: ${JSON.stringify(item)}`];
    return produced.has(exceptionKey(item)) ? [] : [exceptionLoss(item)];
  });
}

// What regenerating a settings file would lose: the app's own entries the generator never writes. Values of entries it does write are its own to set.
export function lostSettings(current: JsonObject, generated: JsonObject): string[] {
  const own = Object.keys(current).filter((key) => key !== SCHEMA && key !== EXTENDS && key !== IGNORE_PATTERNS);
  return own.flatMap((key) => {
    if (NAMED_ENTRIES.includes(key)) return namedLosses(key, current[key], generated[key]);
    if (LISTED_ENTRIES.includes(key)) return listedLosses(key, current[key], generated[key]);
    return key in generated || GENERATED_TAILWIND_KEYS.has(key) ? [] : [`${key} = ${JSON.stringify(current[key])}`];
  });
}

// The old layout extended a sheriff profile and listed generated code to skip; anything else in `extends` or the ignore list was the app's own choice.
export async function lostOxlintSettings(current: JsonObject, generated: JsonObject, configDir: string): Promise<string[]> {
  const extended = oneOrMany(current[EXTENDS]);
  const profiles = await Promise.all(extended.map(async (entry) => (typeof entry === 'string' ? sheriffProfileOf(configDir, entry) : null)));
  const foreign = extended.filter((_entry, index) => profiles[index] === null).map((entry) => `${EXTENDS}: ${JSON.stringify(entry)}`);
  const generatedIgnores = new Set(oneOrMany(generated[IGNORE_PATTERNS]));
  const ignores = oneOrMany(current[IGNORE_PATTERNS])
    .filter((pattern) => !generatedIgnores.has(pattern) && !(typeof pattern === 'string' && isGeneratedPattern(pattern)))
    .map((pattern) => `${IGNORE_PATTERNS}: ${JSON.stringify(pattern)}; sheriff.json ignore'a taşınmalı`);
  return [...foreign, ...ignores, ...lostSettings(current, generated)];
}
