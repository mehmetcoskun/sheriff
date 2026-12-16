import { existsSync, realpathSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { SHERIFF_ROOT } from '#src/source/sheriff-root';
import type { App, Finding } from '#src/types';
import { profileRules, ruleFindings, ruleSettings } from './oxlint-rules';
import { readJsonObject, type JsonObject } from './read-json';

const CONFIG_FILE = '.oxlintrc.json';
const REACT_PROFILE = 'oxlint.react.json';
const NODE_PROFILE = 'oxlint.node.json';
// Only generated code may be left out of linting; hand-written source never is.
const GENERATED_PATTERN = /gql|\.gen\.|\.d\.ts|generated/;

export type ConfigCheck = { findings: Finding[]; notes: Finding[] };

function realPath(path: string): string {
  return existsSync(path) ? realpathSync(path) : path;
}

function extendsFindings(config: JsonObject, configDir: string, profile: string): Finding[] {
  const entries = Array.isArray(config['extends']) ? config['extends'] : [];
  const expected = realPath(join(SHERIFF_ROOT, profile));
  const resolved = entries.flatMap((entry) => (typeof entry === 'string' ? [realPath(resolve(configDir, entry))] : []));
  if (resolved.length === 1 && resolved[0] === expected) return [];
  return [{ file: CONFIG_FILE, text: `extends yalnız sheriff'in ${profile} profilini göstermeli (ör. ../node_modules/sheriff/${profile})` }];
}

function ignoreFindings(config: JsonObject): Finding[] {
  const patterns = Array.isArray(config['ignorePatterns']) ? config['ignorePatterns'] : [];
  const handWritten = patterns.map((pattern) => JSON.stringify(pattern).replaceAll('"', '')).filter((pattern) => !GENERATED_PATTERN.test(pattern));
  return handWritten.map((pattern) => ({ file: CONFIG_FILE, text: `ignorePatterns yalnız üretilmiş kodu dışlayabilir: ${pattern}` }));
}

// React apps use the React profile and every other app the Node profile; base is only their shared foundation.
export async function oxlintConfigCheck(app: App): Promise<ConfigCheck> {
  const path = join(app.dir, CONFIG_FILE);
  const config = await readJsonObject(path);
  if (!config) return { findings: [{ file: CONFIG_FILE, text: `${CONFIG_FILE} yok ya da okunamıyor` }], notes: [] };
  const profile = app.hasReact ? REACT_PROFILE : NODE_PROFILE;
  const rules = ruleFindings(ruleSettings(config), await profileRules(profile));
  return { findings: [...extendsFindings(config, dirname(path), profile), ...ignoreFindings(config), ...rules.findings], notes: rules.notes };
}
