import { existsSync } from 'node:fs';
import { readdir, readFile } from 'node:fs/promises';
import { basename, join, relative } from 'node:path';
import { isRecord, parseJsonc, type JsonValue } from '#src/source/parse-jsonc';
import { runCommand } from '#src/source/run-command';
import type { App } from '#src/types';
import { detectAliases } from './aliases';
import { readProjectConfig } from './project-config';

const ROOT_APP = '.';
const SOURCE_DIRS = ['src', 'test'];
const LOCALES_FOLDER = 'locales';
const DEPENDENCY_GROUPS = ['dependencies', 'devDependencies', 'peerDependencies'];
const SKIPPED_FOLDERS = new Set(['node_modules', 'dist', 'out', 'build', 'coverage']);

function isSkipped(name: string): boolean {
  return name.startsWith('.') || SKIPPED_FOLDERS.has(name);
}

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

async function loadApp(root: string, folder: string, ignore: string[]): Promise<App> {
  const dir = folder === ROOT_APP ? root : join(root, folder);
  const manifest = parseJsonc(await readFile(join(dir, 'package.json'), 'utf8'));
  const sourceDirs = SOURCE_DIRS.filter((sourceDir) => existsSync(join(dir, sourceDir)));
  const dependencies = isRecord(manifest) ? DEPENDENCY_GROUPS.flatMap((group) => keysOf(manifest[group])) : [];
  const packageName = isRecord(manifest) && typeof manifest['name'] === 'string' ? manifest['name'] : basename(dir);
  return {
    name: folder === ROOT_APP ? packageName : folder,
    dir,
    sourceDirs,
    hasReact: dependencies.includes('react'),
    dependencies,
    localesDir: await findLocales(dir, sourceDirs),
    aliases: await detectAliases(dir, manifest),
    ignore,
    scripts: isRecord(manifest) ? stringsOf(manifest['scripts']) : {},
  };
}

// Folders kept out of git (old copies, local tools) are not part of the project.
async function gitIgnored(root: string, folders: string[]): Promise<Set<string>> {
  if (folders.length === 0) return new Set();
  const result = await runCommand(['git', 'check-ignore', ...folders], root);
  return new Set(result.stdout.split('\n').filter(Boolean));
}

// Every immediate subfolder with a package.json is an app; the root is one too when it has its own src/.
async function discoverFolders(root: string): Promise<string[]> {
  const entries = await readdir(root, { withFileTypes: true });
  const candidates = entries
    .filter((entry) => entry.isDirectory() && !isSkipped(entry.name) && existsSync(join(root, entry.name, 'package.json')))
    .map((entry) => entry.name);
  const ignored = await gitIgnored(root, candidates);
  const isRootApp = existsSync(join(root, 'package.json')) && existsSync(join(root, 'src'));
  return [...(isRootApp ? [ROOT_APP] : []), ...candidates.filter((folder) => !ignored.has(folder)).sort()];
}

export async function discoverApps(root: string): Promise<App[]> {
  const config = await readProjectConfig(root);
  const folders = config.apps ?? (await discoverFolders(root));
  const present = folders.filter((folder) => existsSync(join(root, folder, 'package.json')));
  return Promise.all(present.map((folder) => loadApp(root, folder, config.ignore)));
}
