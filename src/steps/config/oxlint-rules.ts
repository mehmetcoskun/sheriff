import { join } from 'node:path';
import { isRecord, type JsonValue } from '#src/source/parse-jsonc';
import { SHERIFF_ROOT } from '#src/source/sheriff-root';
import type { Finding } from '#src/types';
import { readJsonObject, type JsonObject } from './read-json';

export type RuleSetting = { rule: string; value: JsonValue; files: string };

// These carry the "clean code" rules every project shares; an app may tighten other rules but never loosen these.
const CORE_RULES = new Set([
  'no-explicit-any',
  'no-non-null-assertion',
  'consistent-type-assertions',
  'no-nested-ternary',
  'id-length',
  'no-magic-numbers',
  'max-lines',
  'max-lines-per-function',
  'complexity',
  'max-params',
  'max-depth',
  'no-cycle',
  'filename-case',
  'ban-ts-comment',
]);
// Sheriff checks these through the syntax tree instead of oxlint, so no oxlint setting may stand in for them.
const AST_RULES = new Set(['max-params', 'id-length']);
const ALL_FILES = 'tüm dosyalar';
const SEVERITY_NAMES: Record<string, string> = { '2': 'error', '1': 'warn', '0': 'off' };

function baseName(rule: string): string {
  return rule.split('/').pop() ?? rule;
}

function normalized(value: JsonValue): string {
  const [severity, ...options] = Array.isArray(value) ? value : [value];
  const key = JSON.stringify(severity ?? null).replaceAll('"', '');
  return JSON.stringify([SEVERITY_NAMES[key] ?? key, ...options]);
}

function rulesOf(rules: JsonValue | undefined, files: string): RuleSetting[] {
  return isRecord(rules) ? Object.entries(rules).map(([rule, value]) => ({ rule, value, files })) : [];
}

export function ruleSettings(config: JsonObject): RuleSetting[] {
  const overrides = Array.isArray(config['overrides']) ? config['overrides'] : [];
  const fromOverrides = overrides.flatMap((override) => {
    if (!isRecord(override)) return [];
    const patterns = Array.isArray(override['files']) ? override['files'].filter((file) => typeof file === 'string') : [];
    const files = patterns.length > 0 ? patterns.join(', ') : ALL_FILES;
    return rulesOf(override['rules'], files);
  });
  return [...rulesOf(config['rules'], ALL_FILES), ...fromOverrides];
}

// The rules a profile sets at its top level, including those of the base profile it extends.
export async function profileRules(profileFile: string): Promise<Map<string, string>> {
  const profile = (await readJsonObject(join(SHERIFF_ROOT, profileFile))) ?? {};
  const parents = Array.isArray(profile['extends']) ? profile['extends'] : [];
  const inherited = await Promise.all(parents.flatMap((parent) => (typeof parent === 'string' ? [profileRules(parent)] : [])));
  const own = rulesOf(profile['rules'], ALL_FILES).map(({ rule, value }) => [baseName(rule), normalized(value)] as const);
  return new Map([...inherited.flatMap((rules) => [...rules]), ...own]);
}

export function ruleFindings(settings: RuleSetting[], profile: Map<string, string>): { findings: Finding[]; notes: Finding[] } {
  const findings: Finding[] = [];
  const notes: Finding[] = [];
  for (const { rule, value, files } of settings) {
    const name = baseName(rule);
    const expected = profile.get(name);
    const isCore = CORE_RULES.has(name) && (expected !== undefined || AST_RULES.has(name));
    if (isCore && normalized(value) !== expected) findings.push({ file: '.oxlintrc.json', text: `çekirdek kural gevşetilemez: ${rule} (${files})` });
    if (!isCore && normalized(value) !== expected) notes.push({ file: '.oxlintrc.json', text: `istisna: ${rule} = ${JSON.stringify(value)} (${files})` });
  }
  return { findings, notes };
}
