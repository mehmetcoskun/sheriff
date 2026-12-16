import { dirname, matchesGlob, resolve } from 'node:path';
import { OXLINT_CONFIG } from '#src/source/known-names';
import { isRecord, type JsonValue } from '#src/source/parse-jsonc';
import type { Finding } from '#src/types';
import { readJsonObject, type JsonObject } from './read-json';
import { looseness, ruleName, severityOf } from './rule-policy';

type RuleSetting = { rule: string; value: JsonValue; patterns: string[] };
type ProfileOverride = { patterns: string[]; rules: Map<string, JsonValue> };
export type Profile = { rules: Map<string, JsonValue>; categories: Map<string, string>; overrides: ProfileOverride[] };
export type RuleCheck = { findings: Finding[]; notes: Finding[] };

// These carry the "clean code" rules every project shares; an app may tighten them but never loosen them.
const CORE_RULES = new Set([
  'typescript/no-explicit-any',
  'typescript/no-non-null-assertion',
  'typescript/consistent-type-assertions',
  'eslint/no-nested-ternary',
  'eslint/id-length',
  'eslint/no-magic-numbers',
  'typescript/no-magic-numbers',
  'eslint/max-lines',
  'eslint/max-lines-per-function',
  'eslint/complexity',
  'eslint/max-depth',
  'import/no-cycle',
  'unicorn/filename-case',
  'typescript/ban-ts-comment',
]);
// Sheriff checks these itself with the AST; an oxlint setting would only hide that they moved.
const MANAGED_RULES = new Set(['eslint/max-params']);
// Keys that only add to what the profile sets; they are listed as the app's own choices.
const NOTED_KEYS = ['plugins', 'jsPlugins', 'env', 'globals', 'settings'];
const ALL_FILES = 'tüm dosyalar';

function rulesOf(rules: JsonValue | undefined, patterns: string[]): RuleSetting[] {
  return isRecord(rules) ? Object.entries(rules).map(([rule, value]) => ({ rule, value, patterns })) : [];
}

function overridesOf(config: JsonObject): { patterns: string[]; rules: JsonValue | undefined }[] {
  const overrides = Array.isArray(config['overrides']) ? config['overrides'] : [];
  return overrides.flatMap((override) => {
    if (!isRecord(override)) return [];
    const patterns = Array.isArray(override['files']) ? override['files'].filter((file) => typeof file === 'string') : [];
    return [{ patterns, rules: override['rules'] }];
  });
}

function ruleSettings(config: JsonObject): RuleSetting[] {
  const fromOverrides = overridesOf(config).flatMap((override) => rulesOf(override.rules, override.patterns));
  return [...rulesOf(config['rules'], []), ...fromOverrides];
}

function filesOf(setting: RuleSetting): string {
  return setting.patterns.length > 0 ? setting.patterns.join(', ') : ALL_FILES;
}

function namedRules(rules: JsonValue | undefined): [string, JsonValue][] {
  return isRecord(rules) ? Object.entries(rules).map(([rule, value]) => [ruleName(rule), value]) : [];
}

// An app override counts as the profile's own when every file it names also falls under the profile override.
function profileValue(setting: RuleSetting, profile: Profile): JsonValue | undefined {
  const name = ruleName(setting.rule);
  const covering = profile.overrides.findLast(
    (override) =>
      override.rules.has(name) &&
      setting.patterns.length > 0 &&
      setting.patterns.every((pattern) => override.patterns.some((profilePattern) => matchesGlob(pattern, profilePattern))),
  );
  return covering ? covering.rules.get(name) : profile.rules.get(name);
}

// What a profile file sets at its top level, including the profiles it extends.
export async function readProfile(file: string): Promise<Profile> {
  const profile = (await readJsonObject(file)) ?? {};
  const parents = Array.isArray(profile['extends']) ? profile['extends'] : [];
  const inherited = await Promise.all(parents.flatMap((parent) => (typeof parent === 'string' ? [readProfile(resolve(dirname(file), parent))] : [])));
  const categories = isRecord(profile['categories']) ? Object.entries(profile['categories']).map(([name, value]) => [name, severityOf(value)] as const) : [];
  const overrides = overridesOf(profile).map((override) => ({ patterns: override.patterns, rules: new Map(namedRules(override.rules)) }));
  return {
    rules: new Map([...inherited.flatMap((parent) => [...parent.rules]), ...namedRules(profile['rules'])]),
    categories: new Map([...inherited.flatMap((parent) => [...parent.categories]), ...categories]),
    overrides: [...inherited.flatMap((parent) => parent.overrides), ...overrides],
  };
}

function ruleCheck(setting: RuleSetting, profile: Profile): RuleCheck {
  const name = ruleName(setting.rule);
  if (MANAGED_RULES.has(name))
    return { findings: [{ file: OXLINT_CONFIG, text: `sheriff bu kuralı kendisi denetler, ayarı kaldır: ${setting.rule} (${filesOf(setting)})` }], notes: [] };
  const base = profileValue(setting, profile);
  // Repeating the profile's own value, even an "off" it sets for some files, changes nothing.
  const isRepeat = JSON.stringify(setting.value) === JSON.stringify(base);
  const result = CORE_RULES.has(name) && !isRepeat ? looseness(setting.value, base) : 'tighter';
  const isSame = isRepeat || result === 'same';
  if (result === 'looser')
    return { findings: [{ file: OXLINT_CONFIG, text: `çekirdek kural gevşetilemez: ${setting.rule} (${filesOf(setting)})` }], notes: [] };
  if (isSame) return { findings: [], notes: [] };
  return { findings: [], notes: [{ file: OXLINT_CONFIG, text: `istisna: ${setting.rule} = ${JSON.stringify(setting.value)} (${filesOf(setting)})` }] };
}

// A category set lower than the profile turns off every rule in it at once.
function categoryCheck(config: JsonObject, profile: Profile): RuleCheck {
  const categories = isRecord(config['categories']) ? Object.entries(config['categories']) : [];
  const findings: Finding[] = [];
  const notes: Finding[] = [];
  for (const [name, value] of categories) {
    const base = profile.categories.get(name);
    if (base !== undefined && severityOf(value) !== base)
      findings.push({ file: OXLINT_CONFIG, text: `kategori gevşetilemez: ${name} = ${JSON.stringify(value)}` });
    if (base === undefined) notes.push({ file: OXLINT_CONFIG, text: `istisna: kategori ${name} = ${JSON.stringify(value)}` });
  }
  return { findings, notes };
}

export function oxlintRuleCheck(config: JsonObject, profile: Profile): RuleCheck {
  const checks = [...ruleSettings(config).map((setting) => ruleCheck(setting, profile)), categoryCheck(config, profile)];
  const keyNotes = NOTED_KEYS.filter((key) => config[key] !== undefined).map((key) => ({
    file: OXLINT_CONFIG,
    text: `istisna: ${key} = ${JSON.stringify(config[key])}`,
  }));
  return { findings: checks.flatMap((check) => check.findings), notes: [...checks.flatMap((check) => check.notes), ...keyNotes] };
}
