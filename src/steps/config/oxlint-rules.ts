import { dirname, resolve } from 'node:path';
import { OXLINT_CONFIG } from '#src/source/known-names';
import { isRecord, type JsonValue } from '#src/source/parse-jsonc';
import type { Finding } from '#src/types';
import { readJsonObject, type JsonObject } from './read-json';
import { looseness, ruleName, severityOf } from './rule-policy';

type RuleSetting = { rule: string; value: JsonValue; files: string };
export type Profile = { rules: Map<string, JsonValue>; categories: Map<string, string> };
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
  'eslint/max-params',
  'eslint/max-depth',
  'import/no-cycle',
  'unicorn/filename-case',
  'typescript/ban-ts-comment',
]);
// Keys that only add to what the profile sets; they are listed as the app's own choices.
const NOTED_KEYS = ['plugins', 'jsPlugins', 'env', 'globals', 'settings'];
const ALL_FILES = 'tüm dosyalar';

function rulesOf(rules: JsonValue | undefined, files: string): RuleSetting[] {
  return isRecord(rules) ? Object.entries(rules).map(([rule, value]) => ({ rule, value, files })) : [];
}

function ruleSettings(config: JsonObject): RuleSetting[] {
  const overrides = Array.isArray(config['overrides']) ? config['overrides'] : [];
  const fromOverrides = overrides.flatMap((override) => {
    if (!isRecord(override)) return [];
    const patterns = Array.isArray(override['files']) ? override['files'].filter((file) => typeof file === 'string') : [];
    return rulesOf(override['rules'], patterns.length > 0 ? patterns.join(', ') : ALL_FILES);
  });
  return [...rulesOf(config['rules'], ALL_FILES), ...fromOverrides];
}

// What a profile file sets at its top level, including the profiles it extends.
export async function readProfile(file: string): Promise<Profile> {
  const profile = (await readJsonObject(file)) ?? {};
  const parents = Array.isArray(profile['extends']) ? profile['extends'] : [];
  const inherited = await Promise.all(parents.flatMap((parent) => (typeof parent === 'string' ? [readProfile(resolve(dirname(file), parent))] : [])));
  const categories = isRecord(profile['categories']) ? Object.entries(profile['categories']).map(([name, value]) => [name, severityOf(value)] as const) : [];
  return {
    rules: new Map([
      ...inherited.flatMap((parent) => [...parent.rules]),
      ...rulesOf(profile['rules'], ALL_FILES).map(({ rule, value }) => [ruleName(rule), value] as const),
    ]),
    categories: new Map([...inherited.flatMap((parent) => [...parent.categories]), ...categories]),
  };
}

function ruleCheck(setting: RuleSetting, profile: Profile): RuleCheck {
  const name = ruleName(setting.rule);
  const base = profile.rules.get(name);
  const result = CORE_RULES.has(name) ? looseness(setting.value, base) : 'tighter';
  const isSame = result === 'same' || (!CORE_RULES.has(name) && JSON.stringify(setting.value) === JSON.stringify(base));
  if (result === 'looser') return { findings: [{ file: OXLINT_CONFIG, text: `çekirdek kural gevşetilemez: ${setting.rule} (${setting.files})` }], notes: [] };
  if (isSame) return { findings: [], notes: [] };
  return { findings: [], notes: [{ file: OXLINT_CONFIG, text: `istisna: ${setting.rule} = ${JSON.stringify(setting.value)} (${setting.files})` }] };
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
