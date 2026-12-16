import { isRecord, type JsonValue } from '#src/source/parse-jsonc';

export type Looseness = 'same' | 'tighter' | 'looser';

const SEVERITIES: Record<string, string> = { '2': 'error', deny: 'error', error: 'error', '1': 'warn', warn: 'warn', '0': 'off', allow: 'off', off: 'off' };
const PLUGIN_ALIASES: Record<string, string> = { '@typescript-eslint': 'typescript', 'import-x': 'import' };
// oxlint runs these under the eslint name, so both spellings are one rule.
const RULE_ALIASES: Record<string, string> = { 'typescript/no-magic-numbers': 'eslint/no-magic-numbers' };
// A higher bound allows more code through; a lower minimum does the same for names.
const UPPER_BOUNDS = new Set(['max']);
const LOWER_BOUNDS = new Set(['min']);
// Flags and lists of this kind switch part of a rule off when turned on or widened.
const RELAXING_KEY = /^(ignore|allow|skip|exceptions)/;

export function ruleName(rule: string): string {
  const [plugin, name] = rule.includes('/') ? [rule.slice(0, rule.lastIndexOf('/')), rule.slice(rule.lastIndexOf('/') + 1)] : ['eslint', rule];
  const full = `${PLUGIN_ALIASES[plugin] ?? plugin}/${name}`;
  return RULE_ALIASES[full] ?? full;
}

export function severityOf(value: JsonValue | undefined): string {
  const [severity] = Array.isArray(value) ? value : [value];
  const key = JSON.stringify(severity ?? null).replaceAll('"', '');
  return SEVERITIES[key] ?? key;
}

function optionsOf(value: JsonValue | undefined): JsonValue[] {
  return Array.isArray(value) ? value.slice(1) : [];
}

function canonical(value: JsonValue | undefined): string {
  if (Array.isArray(value)) return `[${value.map(canonical).join(',')}]`;
  if (!isRecord(value)) return JSON.stringify(value ?? null);
  return `{${Object.keys(value)
    .sort()
    .map((key) => `${key}:${canonical(value[key])}`)
    .join(',')}}`;
}

// A missing flag or list means the rule's default: off, or nothing allowed.
function emptyLike(other: JsonValue | undefined): JsonValue | undefined {
  if (typeof other === 'boolean') return false;
  return Array.isArray(other) ? [] : undefined;
}

function compareRelaxing(app: JsonValue | undefined, profile: JsonValue | undefined): Looseness {
  const own = app ?? emptyLike(profile);
  const base = profile ?? emptyLike(app);
  if (canonical(own) === canonical(base)) return 'same';
  if (typeof own === 'boolean' && typeof base === 'boolean') return own ? 'looser' : 'tighter';
  if (Array.isArray(own) && Array.isArray(base))
    return own.every((item) => base.some((allowed) => canonical(allowed) === canonical(item))) ? 'tighter' : 'looser';
  return 'looser';
}

function compareKey(key: string, app: JsonValue | undefined, profile: JsonValue | undefined): Looseness {
  if (RELAXING_KEY.test(key)) return compareRelaxing(app, profile);
  if (canonical(app) === canonical(profile)) return 'same';
  if (typeof app === 'number' && typeof profile === 'number' && UPPER_BOUNDS.has(key)) return app < profile ? 'tighter' : 'looser';
  if (typeof app === 'number' && typeof profile === 'number' && LOWER_BOUNDS.has(key)) return app > profile ? 'tighter' : 'looser';
  return 'looser';
}

function compareOption(app: JsonValue | undefined, profile: JsonValue | undefined): Looseness {
  if (typeof app === 'number' && typeof profile === 'number') return compareKey('max', app, profile);
  if (!isRecord(app) || !isRecord(profile)) return canonical(app) === canonical(profile) ? 'same' : 'looser';
  const keys = [...new Set([...Object.keys(app), ...Object.keys(profile)])];
  return combine(keys.map((key) => compareKey(key, app[key], profile[key])));
}

function combine(results: Looseness[]): Looseness {
  if (results.includes('looser')) return 'looser';
  return results.includes('tighter') ? 'tighter' : 'same';
}

// A core rule may be repeated or made stricter, never turned down or widened.
export function looseness(app: JsonValue, profile: JsonValue | undefined): Looseness {
  if (severityOf(app) !== 'error') return 'looser';
  const appOptions = optionsOf(app);
  const profileOptions = optionsOf(profile);
  const length = Math.max(appOptions.length, profileOptions.length);
  return combine(Array.from({ length }, (_unused, index) => compareOption(appOptions[index], profileOptions[index])));
}
