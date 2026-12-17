import { canonical } from '#src/profile/canonical-json';
import type { JsonObject } from '#src/profile/oxlint-profile';
import { EXTENDS, OVERRIDES } from '#src/profile/setting-keys';
import { isRecord, type JsonValue } from '#src/source/parse-jsonc';
import { looseness, severityOf } from './rule-policy';

const RULES = 'rules';
const ERROR = 'error';
const OWN_KEYS = new Set([RULES, OVERRIDES, EXTENDS]);

// Rules are compared as written: another spelling of a rule is another key, so the file is not the profile.
function rulesOf(value: JsonValue | undefined): Map<string, JsonValue> {
  return new Map(isRecord(value) ? Object.entries(value) : []);
}

function listOf(value: JsonValue | undefined): JsonValue[] {
  return Array.isArray(value) ? value : [];
}

function filesOf(override: JsonValue): string {
  const files = isRecord(override) ? override['files'] : undefined;
  return Array.isArray(files) ? files.map((file) => (typeof file === 'string' ? file : JSON.stringify(file))).join(', ') : JSON.stringify(files ?? null);
}

// Each profile rule the app's file sets apart: missing or weaker is loosened, anything else is simply not the profile.
function ruleDrift(app: JsonValue | undefined, profile: JsonValue | undefined): string[] {
  const own = rulesOf(app);
  const expected = rulesOf(profile);
  const changed = [...expected].flatMap(([rule, value]) => {
    const setting = own.get(rule);
    if (setting === undefined) return [`gevşetilmiş kural: ${rule} (ayarda yok)`];
    if (canonical(setting) === canonical(value)) return [];
    return [looseness(setting, value) === 'looser' ? `gevşetilmiş kural: ${rule}` : `kural profilden farklı: ${rule}`];
  });
  const extra = [...own.keys()].filter((rule) => !expected.has(rule)).map((rule) => `profilde olmayan kural: ${rule}`);
  return [...changed, ...extra];
}

// Against the profile's own setting when it has one; a rule the profile leaves to its category is loosened only by being turned down.
function isLoosened(value: JsonValue, profile: JsonValue | undefined): boolean {
  return profile === undefined ? severityOf(value) !== ERROR : looseness(value, profile) === 'looser';
}

// An override of the app's own that turns a rule down is a loosened rule for those files; the profile's overrides must all be there, in order.
function overrideDrift(app: JsonValue | undefined, profile: JsonValue | undefined, profileRules: Map<string, JsonValue>): string[] {
  const own = listOf(app);
  const expected = listOf(profile);
  if (canonical(own) === canonical(expected)) return [];
  const expectedSet = new Set(expected.map(canonical));
  const ownSet = new Set(own.map(canonical));
  const missing = expected.filter((override) => !ownSet.has(canonical(override))).map((override) => `override eksik: ${filesOf(override)}`);
  const extra = own
    .filter((override) => !expectedSet.has(canonical(override)))
    .flatMap((override) => {
      const rules = rulesOf(isRecord(override) ? override[RULES] : undefined);
      const loosened = [...rules].filter(([rule, value]) => isLoosened(value, profileRules.get(rule))).map(([rule]) => rule);
      return loosened.length > 0
        ? loosened.map((rule) => `gevşetilmiş kural: ${rule} (${filesOf(override)})`)
        : [`profilde olmayan override: ${filesOf(override)}`];
    });
  const isReordered = missing.length === 0 && extra.length === 0;
  return isReordered ? ['override sırası profilden farklı'] : [...missing, ...extra];
}

function keyDrift(app: JsonObject, profile: JsonObject, label: string, skipped: Set<string>): string[] {
  const keys = [...new Set([...Object.keys(profile), ...Object.keys(app)])].filter((key) => !skipped.has(key));
  return keys.filter((key) => canonical(app[key]) !== canonical(profile[key])).map((key) => `${label} profilden farklı: ${key}`);
}

// What sets the app's oxlint file apart from the generated profile; parsed content counts, not spacing or key order.
export function oxlintDrift(app: JsonObject, profile: JsonObject): string[] {
  if (canonical(app) === canonical(profile)) return [];
  const extended = app[EXTENDS] === undefined ? [] : ['extends kullanılmaz; ayar bağımsız ve tam olmalı'];
  return [
    ...extended,
    ...ruleDrift(app[RULES], profile[RULES]),
    ...overrideDrift(app[OVERRIDES], profile[OVERRIDES], rulesOf(profile[RULES])),
    ...keyDrift(app, profile, 'ayar', OWN_KEYS),
  ];
}

export function prettierDrift(app: JsonObject, profile: JsonObject): string[] {
  return keyDrift(app, profile, 'prettier ayarı', new Set());
}
