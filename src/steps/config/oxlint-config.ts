import { basename, dirname, join } from 'node:path';
import { isGeneratedPattern, sheriffProfileOf } from '#src/profile/legacy-oxlint';
import { NODE_PROFILE, REACT_PROFILE } from '#src/profile/oxlint-profile';
import { OXLINT_CONFIG } from '#src/source/known-names';
import { SHERIFF_ROOT } from '#src/source/sheriff-root';
import type { App, Finding } from '#src/types';
import { oxlintRuleCheck, readProfile, type RuleCheck } from './oxlint-rules';
import { readConfigObject, type JsonObject } from './read-json';

async function extendedProfile(config: JsonObject, configDir: string, profile: string): Promise<string | null> {
  const entries = Array.isArray(config['extends']) ? config['extends'] : [];
  const [only] = entries;
  if (entries.length !== 1 || typeof only !== 'string') return null;
  const file = await sheriffProfileOf(configDir, only);
  return file !== null && basename(file) === profile ? file : null;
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
