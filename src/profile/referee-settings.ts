import { realpathSync } from 'node:fs';
import { writeFile } from 'node:fs/promises';
import { isAbsolute, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { isRecord, type JsonValue } from '#src/source/parse-jsonc';
import type { App } from '#src/types';
import type { AppProfile } from './app-profile';
import { ASTRO_SORTER_PATH } from './astro-sorter';
import type { JsonObject } from './oxlint-profile';
import { ASTRO_SORTER_FILE, TAILWIND_CONFIG, TAILWIND_STYLESHEET } from './prettier-profile';
import { IGNORE_PATTERNS, OVERRIDES, SCHEMA } from './setting-keys';

const FILES = 'files';
const PLUGINS = 'plugins';
// Sheriff's own copies, so a check never depends on what the app has installed; the names are literals so knip sees them used.
const PLUGIN_PATHS: Record<string, string> = {
  '@ianvs/prettier-plugin-sort-imports': fileURLToPath(import.meta.resolve('@ianvs/prettier-plugin-sort-imports')),
  'prettier-plugin-astro': fileURLToPath(import.meta.resolve('prettier-plugin-astro')),
  'prettier-plugin-tailwindcss': fileURLToPath(import.meta.resolve('prettier-plugin-tailwindcss')),
  [`./${ASTRO_SORTER_FILE}`]: ASTRO_SORTER_PATH,
};

// oxlint matches against the real path, so a folder reached through a link (macOS /var is /private/var) is anchored by its real one.
function anchored(app: App, glob: JsonValue): JsonValue {
  return typeof glob === 'string' && !isAbsolute(glob) ? join(realpathSync(app.dir), glob) : glob;
}

// Override globs count from the setting's own folder; written outside the app, they are anchored to it so they still pick the same files.
function anchoredOverride(app: App, override: JsonValue): JsonValue {
  if (!isRecord(override)) return override;
  const files = override[FILES];
  return { ...override, [FILES]: Array.isArray(files) ? files.map((glob) => anchored(app, glob)) : anchored(app, files ?? null) };
}

// The oxlint setting sheriff lints with: the profile without the app's exceptions, anchored to the app; the file list is sheriff's, so ignore patterns have nothing left to do.
export function refereeOxlint(app: App, profile: AppProfile): JsonObject {
  const { [SCHEMA]: _schema, [IGNORE_PATTERNS]: _ignored, ...rest } = profile.checkedOxlint;
  const overrides = profile.checkedOxlint[OVERRIDES];
  return { ...rest, [OVERRIDES]: Array.isArray(overrides) ? overrides.map((override) => anchoredOverride(app, override)) : [] };
}

// The Prettier setting sheriff formats with: the profile with sheriff's plugin copies and the app's Tailwind path made absolute.
export function refereePrettier(app: App, profile: AppProfile): JsonObject {
  const plugins = profile.prettier[PLUGINS];
  const setting: JsonObject = {
    ...profile.prettier,
    [PLUGINS]: Array.isArray(plugins) ? plugins.map((name) => (typeof name === 'string' ? (PLUGIN_PATHS[name] ?? name) : name)) : [],
  };
  for (const key of [TAILWIND_STYLESHEET, TAILWIND_CONFIG]) {
    const path = setting[key];
    if (typeof path === 'string') setting[key] = join(app.dir, path);
  }
  return setting;
}

export async function writeSetting(dir: string, name: string, value: JsonObject): Promise<string> {
  const path = join(dir, name);
  await writeFile(path, JSON.stringify(value));
  return path;
}
