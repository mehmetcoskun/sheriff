import { existsSync } from 'node:fs';
import { join } from 'node:path';
import { PRETTIER_CONFIG, type AppProfile } from '#src/profile/app-profile';
import { ASTRO_SORTER_FILE, TAILWIND_CONFIG } from '#src/profile/prettier-profile';
import { EXPO_PACKAGE } from '#src/source/known-names';
import { readConfigObject } from '#src/source/read-json';
import { readText } from '#src/source/read-text';
import type { App, Finding } from '#src/types';
import { prettierDrift } from './settings-drift';

const EXPO_TAILWIND_CONFIG = './tailwind.config.js';

// KK 28: an Expo app formats its NativeWind classes against the Tailwind config file.
function expoFindings(app: App, profile: AppProfile): Finding[] {
  if (!app.dependencies.includes(EXPO_PACKAGE) || profile.prettier[TAILWIND_CONFIG] === EXPO_TAILWIND_CONFIG) return [];
  return [{ file: PRETTIER_CONFIG, text: `Expo uygulamasında Tailwind ${TAILWIND_CONFIG}: '${EXPO_TAILWIND_CONFIG}' olmalı` }];
}

export async function prettierConfigFindings(app: App, profile: AppProfile): Promise<Finding[]> {
  const config = await readConfigObject(join(app.dir, PRETTIER_CONFIG));
  const problems = profile.problems.map((text) => ({ file: PRETTIER_CONFIG, text }));
  if (config === 'yok')
    return [{ file: PRETTIER_CONFIG, text: `${PRETTIER_CONFIG} yok; sheriff sync --write ile üretilir` }, ...problems, ...expoFindings(app, profile)];
  if (typeof config === 'string') return [{ file: PRETTIER_CONFIG, text: `${PRETTIER_CONFIG} ${config}` }];
  const drift = prettierDrift(config, profile.prettier).map((text) => ({ file: PRETTIER_CONFIG, text }));
  return [...drift, ...problems, ...expoFindings(app, profile)];
}

// The Astro sorter is code Prettier runs; only sheriff's own text is trusted, so any change to it is red like a changed setting.
export async function astroSorterFindings(app: App, profile: AppProfile): Promise<Finding[]> {
  if (profile.astroSorter === null) return [];
  const path = join(app.dir, ASTRO_SORTER_FILE);
  const current = existsSync(path) ? await readText(path) : null;
  if (current === profile.astroSorter) return [];
  return [{ file: ASTRO_SORTER_FILE, text: `${ASTRO_SORTER_FILE} yok ya da sheriff'in ürettiğinden farklı; sheriff sync --write ile yeniden yazılır` }];
}
