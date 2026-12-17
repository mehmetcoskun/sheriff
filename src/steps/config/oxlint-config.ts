import { join } from 'node:path';
import type { AppProfile } from '#src/profile/app-profile';
import { OXLINT_CONFIG } from '#src/source/known-names';
import { readConfigObject } from '#src/source/read-json';
import type { App, Finding } from '#src/types';
import { oxlintDrift } from './settings-drift';

const SYNC_HINT = 'sheriff sync --write ile üretilir';

// The app's oxlint file must be the generated profile itself, so the app's own `oxlint` measures exactly what sheriff does.
export async function oxlintConfigFindings(app: App, profile: AppProfile): Promise<Finding[]> {
  const config = await readConfigObject(join(app.dir, OXLINT_CONFIG));
  if (config === 'yok') return [{ file: OXLINT_CONFIG, text: `${OXLINT_CONFIG} yok; ${SYNC_HINT}` }];
  if (typeof config === 'string') return [{ file: OXLINT_CONFIG, text: `${OXLINT_CONFIG} ${config}` }];
  return oxlintDrift(config, profile.oxlint).map((text) => ({ file: OXLINT_CONFIG, text }));
}
