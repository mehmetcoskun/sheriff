import { existsSync, realpathSync } from 'node:fs';
import { basename, dirname, join, resolve } from 'node:path';
import { MANIFEST_FILE, OXLINT_CONFIG, SHERIFF_PACKAGE } from '#src/source/known-names';
import { SHERIFF_ROOT } from '#src/source/sheriff-root';
import type { App, Finding } from '#src/types';
import { oxlintRuleCheck, readProfile, type RuleCheck } from './oxlint-rules';
import { readConfigObject, readJsonObject, type JsonObject } from './read-json';

const REACT_PROFILE = 'oxlint.react.json';
const NODE_PROFILE = 'oxlint.node.json';
// Only generated code may be left out of linting: a generated file name, or everything below a generated folder.
const GENERATED_FILE = /^[\w*.-]*\.(gen\.[cm]?[jt]sx?|d\.[cm]?ts)$/;
const GENERATED_FOLDERS = new Set(['gql', 'generated', '__generated__']);
const WILDCARD_SEGMENT = /^\*[\w*.]*$/;

function realPath(path: string): string {
  return existsSync(path) ? realpathSync(path) : path;
}

// Any installed copy of sheriff counts, global or local, as long as the file is its profile for this kind of app.
async function isSheriffProfile(file: string, profile: string): Promise<boolean> {
  if (basename(file) !== profile) return false;
  const manifest = await readJsonObject(join(dirname(file), MANIFEST_FILE));
  return manifest?.['name'] === SHERIFF_PACKAGE;
}

async function extendedProfile(config: JsonObject, configDir: string, profile: string): Promise<string | null> {
  const entries = Array.isArray(config['extends']) ? config['extends'] : [];
  const resolved = entries.flatMap((entry) => (typeof entry === 'string' ? [realPath(resolve(configDir, entry))] : []));
  const [only] = resolved;
  return resolved.length === 1 && only !== undefined && (await isSheriffProfile(only, profile)) ? only : null;
}

function isGeneratedPattern(pattern: string): boolean {
  const segments = pattern.split('/');
  const last = segments.at(-1) ?? '';
  if (GENERATED_FILE.test(last)) return true;
  const folder = segments.findIndex((segment) => GENERATED_FOLDERS.has(segment));
  return folder >= 0 && segments.slice(folder + 1).every((segment) => WILDCARD_SEGMENT.test(segment));
}

function ignoreFindings(config: JsonObject): Finding[] {
  const patterns = Array.isArray(config['ignorePatterns']) ? config['ignorePatterns'] : [];
  const handWritten = patterns
    .map((pattern) => (typeof pattern === 'string' ? pattern : JSON.stringify(pattern)))
    .filter((pattern) => !isGeneratedPattern(pattern));
  return handWritten.map((pattern) => ({ file: OXLINT_CONFIG, text: `ignorePatterns yalnız üretilmiş kodu dışlayabilir: ${pattern}` }));
}

// React apps use the React profile and every other app the Node profile; base is only their shared foundation.
export async function oxlintConfigCheck(app: App): Promise<RuleCheck> {
  const path = join(app.dir, OXLINT_CONFIG);
  const config = await readConfigObject(path);
  if (typeof config === 'string') return { findings: [{ file: OXLINT_CONFIG, text: `${OXLINT_CONFIG} ${config}` }], notes: [] };
  const profileName = app.hasReact ? REACT_PROFILE : NODE_PROFILE;
  const profile = await extendedProfile(config, dirname(path), profileName);
  const extendsFinding = {
    file: OXLINT_CONFIG,
    text: `extends yalnız sheriff'in ${profileName} profilini göstermeli (ör. ../node_modules/sheriff/${profileName})`,
  };
  const rules = oxlintRuleCheck(config, await readProfile(profile ?? join(SHERIFF_ROOT, profileName)));
  return { findings: [...(profile ? [] : [extendsFinding]), ...ignoreFindings(config), ...rules.findings], notes: rules.notes };
}
