import { existsSync } from 'node:fs';
import { readdir, readFile } from 'node:fs/promises';
import { join, relative } from 'node:path';
import { DEPENDENCY_GROUPS } from '#src/source/known-names';
import { isRecord, parseJsonc, type JsonValue } from '#src/source/parse-jsonc';
import type { App, Finding } from '#src/types';
import { detectAliases } from './aliases';
import { discoverFolders, listedFolders, ROOT_FOLDER } from './app-folders';
import { readProjectConfig, type ProjectConfig } from './project-config';

const SOURCE_DIRS = ['src', 'test'];
// Expo Router keeps its screens in a root app/ folder, which is source like src/.
const EXPO_ROUTER_DIR = 'app';
const LOCALES_FOLDER = 'locales';
const REPO_ID = 'repo';

export type Discovery = { apps: App[]; problems: Finding[] };

function keysOf(value: JsonValue | undefined): string[] {
  return isRecord(value) ? Object.keys(value) : [];
}

function stringsOf(value: JsonValue | undefined): Record<string, string> {
  if (!isRecord(value)) return {};
  return Object.fromEntries(Object.entries(value).flatMap(([key, text]) => (typeof text === 'string' ? [[key, text]] : [])));
}

async function findLocales(dir: string, sourceDirs: string[]): Promise<string | null> {
  for (const sourceDir of sourceDirs) {
    const entries = await readdir(join(dir, sourceDir), { recursive: true, withFileTypes: true });
    const found = entries.find((entry) => entry.isDirectory() && entry.name === LOCALES_FOLDER && !relative(dir, entry.parentPath).includes('node_modules'));
    if (found) return relative(dir, join(found.parentPath, found.name));
  }
  return null;
}

// The id is the folder relative to the root, so nested workspaces stay apart; it never collides with the repo-level results.
function appId(folder: string): string {
  return folder === REPO_ID ? `./${REPO_ID}` : folder;
}

async function loadApp(root: string, folder: string, config: ProjectConfig): Promise<App> {
  const dir = folder === ROOT_FOLDER ? root : join(root, folder);
  const manifest = parseJsonc(await readFile(join(dir, 'package.json'), 'utf8'));
  const dependencies = isRecord(manifest) ? DEPENDENCY_GROUPS.flatMap((group) => keysOf(manifest[group])) : [];
  const candidates = dependencies.includes('expo-router') ? [...SOURCE_DIRS, EXPO_ROUTER_DIR] : SOURCE_DIRS;
  const sourceDirs = candidates.filter((sourceDir) => existsSync(join(dir, sourceDir)));
  return {
    name: appId(folder),
    dir,
    sourceDirs,
    hasReact: dependencies.includes('react'),
    dependencies,
    localesDir: await findLocales(dir, sourceDirs),
    aliases: await detectAliases(dir, manifest),
    ignore: config.ignore,
    externalNames: config.externalNames,
    scripts: isRecord(manifest) ? stringsOf(manifest['scripts']) : {},
  };
}

export async function discoverApps(root: string): Promise<Discovery> {
  const config = await readProjectConfig(root);
  const listed = config.apps ? listedFolders(root, config.apps) : { present: await discoverFolders(root), missing: [] };
  const apps = await Promise.all(listed.present.map((folder) => loadApp(root, folder, config)));
  const missing = listed.missing.map((folder) => ({ file: 'sheriff.json', text: `listede var, bulunamadı: ${folder} (klasör ya da package.json yok)` }));
  const none = apps.length === 0 ? [{ file: 'package.json', text: 'uygulama bulunamadı (package.json taşıyan klasör yok)' }] : [];
  return { apps, problems: [...config.problems, ...missing, ...none] };
}
