import { existsSync } from 'node:fs';
import { readdir, readFile } from 'node:fs/promises';
import { basename, join, relative } from 'node:path';
import { isRecord, parseJsonc, type JsonValue } from '#src/source/parse-jsonc';
import type { App } from '#src/types';
import { detectAliases } from './aliases';
import { readProjectConfig } from './project-config';

const ROOT_APP = '.';
const SOURCE_DIRS = ['src', 'test'];
const LOCALES_FOLDER = 'locales';
const SKIPPED_FOLDERS = new Set(['node_modules', 'dist', 'out', 'build', 'coverage']);

function isSkipped(name: string): boolean {
  return name.startsWith('.') || SKIPPED_FOLDERS.has(name);
}

function keysOf(value: JsonValue | undefined): string[] {
  return isRecord(value) ? Object.keys(value) : [];
}

async function findLocales(dir: string, sourceDirs: string[]): Promise<string | null> {
  for (const sourceDir of sourceDirs) {
    const entries = await readdir(join(dir, sourceDir), { recursive: true, withFileTypes: true });
    const found = entries.find((entry) => entry.isDirectory() && entry.name === LOCALES_FOLDER && !relative(dir, entry.parentPath).includes('node_modules'));
    if (found) return relative(dir, join(found.parentPath, found.name));
  }
  return null;
}

async function loadApp(root: string, folder: string, ignore: string[]): Promise<App> {
  const dir = folder === ROOT_APP ? root : join(root, folder);
  const manifest = parseJsonc(await readFile(join(dir, 'package.json'), 'utf8'));
  const sourceDirs = SOURCE_DIRS.filter((sourceDir) => existsSync(join(dir, sourceDir)));
  const dependencies = isRecord(manifest) ? [...keysOf(manifest['dependencies']), ...keysOf(manifest['devDependencies'])] : [];
  const packageName = isRecord(manifest) && typeof manifest['name'] === 'string' ? manifest['name'] : basename(dir);
  return {
    name: folder === ROOT_APP ? packageName : folder,
    dir,
    sourceDirs,
    hasReact: dependencies.includes('react'),
    localesDir: await findLocales(dir, sourceDirs),
    aliases: await detectAliases(dir, manifest),
    ignore,
    scripts: isRecord(manifest) ? keysOf(manifest['scripts']) : [],
  };
}

// Every immediate subfolder with a package.json is an app; the root is one too when it has its own src/.
async function discoverFolders(root: string): Promise<string[]> {
  const entries = await readdir(root, { withFileTypes: true });
  const folders = entries.filter((entry) => entry.isDirectory() && !isSkipped(entry.name) && existsSync(join(root, entry.name, 'package.json')));
  const isRootApp = existsSync(join(root, 'package.json')) && existsSync(join(root, 'src'));
  return [...(isRootApp ? [ROOT_APP] : []), ...folders.map((entry) => entry.name).sort()];
}

export async function discoverApps(root: string): Promise<App[]> {
  const config = await readProjectConfig(root);
  const folders = config.apps ?? (await discoverFolders(root));
  const present = folders.filter((folder) => existsSync(join(root, folder, 'package.json')));
  return Promise.all(present.map((folder) => loadApp(root, folder, config.ignore)));
}
