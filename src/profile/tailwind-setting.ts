import { existsSync, readdirSync } from 'node:fs';
import { join, normalize } from 'node:path';
import { minVersion, validRange } from 'semver';
import { MANIFEST_FILE } from '#src/source/known-names';
import { isRecord, parseJsonc } from '#src/source/parse-jsonc';
import { projectFiles } from '#src/source/project-files';
import { readText } from '#src/source/read-text';
import type { App } from '#src/types';
import { TAILWIND_CONFIG, TAILWIND_STYLESHEET, type TailwindSetting } from './prettier-profile';

export const TAILWIND_PACKAGE = 'tailwindcss';
// Tailwind 4 moved its setting from a config file into the stylesheet that imports it.
const STYLESHEET_SINCE_MAJOR = 4;
const STYLESHEET = /\.css$/;
const TAILWIND_IMPORT = /@import\s+(?:url\()?\s*['"]tailwindcss(?:\/[^'"]*)?['"]/;
const CONFIG_FILE = /^tailwind\.config\.[cm]?[jt]s$/;
const CURRENT_DIR = './';

// The paths the app's current setting names, so a choice it already made among several stylesheets is kept.
export type TailwindPreference = Partial<Record<TailwindSetting['key'], string>>;

// Tailwind's own setting found, or why not: the app has Tailwind but nothing the plugin could read.
export type TailwindResult = { setting: TailwindSetting | null; problem: string | null };

function declaredRange(manifestText: string): string | null {
  const manifest = parseJsonc(manifestText);
  for (const group of ['dependencies', 'devDependencies', 'peerDependencies']) {
    const entries = isRecord(manifest) ? manifest[group] : undefined;
    const range = isRecord(entries) ? entries[TAILWIND_PACKAGE] : undefined;
    if (typeof range === 'string') return range;
  }
  return null;
}

async function tailwindMajor(app: App): Promise<number | null> {
  const range = declaredRange(await readText(join(app.dir, MANIFEST_FILE)));
  if (range === null || validRange(range) === null) return null;
  return minVersion(range)?.major ?? null;
}

function appRelative(path: string): string {
  return normalize(path).replace(/^\.\//, '');
}

function written(path: string): string {
  return `${CURRENT_DIR}${path}`;
}

async function stylesheets(app: App): Promise<string[]> {
  const files = (await projectFiles(app)).filter((path) => STYLESHEET.test(path));
  const texts = await Promise.all(files.map(async (path) => ({ path, text: await readText(join(app.dir, path)) })));
  return texts.filter(({ text }) => TAILWIND_IMPORT.test(text)).map(({ path }) => path);
}

function chosen(key: TailwindSetting['key'], candidates: string[], preferred: string | undefined, what: string): TailwindResult {
  const kept = preferred !== undefined && candidates.includes(appRelative(preferred)) ? preferred : undefined;
  if (kept) return { setting: { key, path: kept }, problem: null };
  const [only] = candidates;
  if (candidates.length === 1 && only) return { setting: { key, path: written(only) }, problem: null };
  const problem = candidates.length === 0 ? `Tailwind ${what} bulunamadı` : `Tailwind ${what} belirsiz (${candidates.join(', ')}); ayarda biri yazılı olmalı`;
  return { setting: null, problem };
}

// The setting Tailwind's Prettier plugin reads, taken from the app's own files; a path the app already names stays when it is still valid.
export async function tailwindSetting(app: App, preference: TailwindPreference): Promise<TailwindResult> {
  const major = await tailwindMajor(app);
  if (major !== null && major < STYLESHEET_SINCE_MAJOR) {
    const configs = readdirSync(app.dir).filter((name) => CONFIG_FILE.test(name) && existsSync(join(app.dir, name)));
    return chosen(TAILWIND_CONFIG, configs, preference[TAILWIND_CONFIG], 'ayar dosyası (tailwind.config.*)');
  }
  return chosen(TAILWIND_STYLESHEET, await stylesheets(app), preference[TAILWIND_STYLESHEET], "stil dosyası (@import 'tailwindcss')");
}
