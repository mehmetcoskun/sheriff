import { readFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { isRecord, parseJsonc, type JsonValue } from '#src/source/parse-jsonc';
import { SHERIFF_ROOT } from '#src/source/sheriff-root';
import type { LintException } from '#src/types';
import { canonical } from './canonical-json';
import { escapedPath } from './lint-exceptions';

export type JsonObject = { [key: string]: JsonValue };

export const REACT_PROFILE = 'oxlint.react.json';
export const NODE_PROFILE = 'oxlint.node.json';
const SCHEMA = './node_modules/oxlint/configuration_schema.json';
// Keys whose entries the extending file adds to; plugins and overrides keep the parent's entries first.
const MERGED_OBJECTS = ['categories', 'rules', 'env', 'globals', 'settings'];
// Every key a profile file may hold; another one would be dropped from the generated setting without a word.
const KNOWN_KEYS = new Set(['$schema', 'extends', 'plugins', 'overrides', ...MERGED_OBJECTS]);
const ENTITY_FILES = '**/*.entity.ts';
const FILENAME_RULE = 'unicorn/filename-case';
export const OFF = 'off';
export const ENTITY_OVERRIDE: JsonObject = { files: [ENTITY_FILES], rules: { 'import/no-cycle': OFF } };

// What the generator knows about an app's lint: its profile, the router folder that follows its own file names, what is generated and its exceptions.
export type OxlintFacts = {
  profile: typeof REACT_PROFILE | typeof NODE_PROFILE;
  routeGlob: string | null;
  ignorePatterns: string[];
  exceptions: LintException[];
  // Entity files of an ORM import each other by design; only such an app needs the profile's entity override.
  hasEntities: boolean;
};

function readProfileFile(file: string): JsonObject {
  const value = parseJsonc(readFileSync(file, 'utf8'));
  return isRecord(value) ? value : {};
}

function listOf(value: JsonValue | undefined): JsonValue[] {
  return Array.isArray(value) ? value : [];
}

function mergedObject(parent: JsonValue | undefined, own: JsonValue | undefined): JsonObject | undefined {
  if (!isRecord(parent) && !isRecord(own)) return undefined;
  return { ...(isRecord(parent) ? parent : {}), ...(isRecord(own) ? own : {}) };
}

// The profile file with every file it extends folded in: plugins and overrides parent first, objects merged key by key with the child winning. The generated setting stands alone, so this is what the app runs with.
function flattened(file: string): JsonObject {
  const own = readProfileFile(file);
  const unknown = Object.keys(own).filter((key) => !KNOWN_KEYS.has(key));
  if (unknown.length > 0) throw new Error(`${file}: profil anahtarı tanınmıyor: ${unknown.join(', ')}`);
  const parents = listOf(own['extends']).flatMap((parent) => (typeof parent === 'string' ? [flattened(resolve(dirname(file), parent))] : []));
  const result: JsonObject = {};
  for (const layer of [...parents, own]) {
    const plugins = [...new Set([...listOf(result['plugins']), ...listOf(layer['plugins'])])];
    if (plugins.length > 0) result['plugins'] = plugins;
    for (const key of MERGED_OBJECTS) {
      const merged = mergedObject(result[key], layer[key]);
      if (merged) result[key] = merged;
    }
    const overrides = [...listOf(result['overrides']), ...listOf(layer['overrides'])];
    if (overrides.length > 0) result['overrides'] = overrides;
  }
  return result;
}

// The router's own grammar names its files, which the structure step checks; only its folder is let off kebab-case.
function routeOverride(glob: string | null): JsonObject[] {
  return glob ? [{ files: [glob], rules: { [FILENAME_RULE]: OFF } }] : [];
}

function exceptionOverrides(exceptions: LintException[]): JsonObject[] {
  return exceptions.map((exception) => ({ files: exception.files.map(escapedPath), rules: { [exception.rule]: OFF } }));
}

// The app's whole oxlint setting, standing on its own: nothing is extended from node_modules.
export function oxlintProfile(facts: OxlintFacts): JsonObject {
  const profile = flattened(join(SHERIFF_ROOT, facts.profile));
  const own = listOf(profile['overrides']).filter((override) => facts.hasEntities || canonical(override) !== canonical(ENTITY_OVERRIDE));
  const overrides = [...own, ...routeOverride(facts.routeGlob), ...exceptionOverrides(facts.exceptions)];
  return { $schema: SCHEMA, ...profile, ignorePatterns: facts.ignorePatterns, overrides };
}
