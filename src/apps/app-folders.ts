import { existsSync, realpathSync } from 'node:fs';
import { glob, readdir } from 'node:fs/promises';
import { join } from 'node:path';
import { GIT, MANIFEST_FILE, NUL } from '#src/source/known-names';
import { isRecord, parseJsonc, type JsonValue } from '#src/source/parse-jsonc';
import { readText } from '#src/source/read-text';
import { runCommand } from '#src/source/run-command';

export const ROOT_FOLDER = '.';
const SKIPPED_FOLDERS = new Set(['node_modules', 'dist', 'out', 'build', 'coverage']);

function isSkipped(name: string): boolean {
  return name.startsWith('.') || SKIPPED_FOLDERS.has(name);
}

function hasManifest(root: string, folder: string): boolean {
  return existsSync(join(root, folder, MANIFEST_FILE));
}

const CURRENT_DIR_PREFIX = /^\.\//;

export function workspacePatterns(manifest: JsonValue): string[] | null {
  if (!isRecord(manifest)) return null;
  const workspaces = manifest['workspaces'];
  const list = isRecord(workspaces) ? workspaces['packages'] : workspaces;
  // Bun accepts ./apps/* as well as apps/*; paths are compared without the prefix.
  return Array.isArray(list) ? list.filter((item) => typeof item === 'string').map((item) => item.replace(CURRENT_DIR_PREFIX, '')) : null;
}

async function expand(root: string, patterns: string[]): Promise<string[]> {
  const folders: string[] = [];
  for await (const folder of glob(patterns, { cwd: root })) folders.push(folder);
  return folders.filter((folder) => !folder.split('/').some(isSkipped));
}

async function firstLevel(root: string): Promise<string[]> {
  const entries = await readdir(root, { withFileTypes: true });
  return entries.filter((entry) => entry.isDirectory() && !isSkipped(entry.name)).map((entry) => entry.name);
}

// Only what git ignores is left out; a new app that is not committed yet is still checked.
async function gitIgnored(root: string, folders: string[]): Promise<Set<string>> {
  if (folders.length === 0) return new Set();
  const result = await runCommand([GIT, 'check-ignore', '-z', '--stdin'], root, { input: folders.join(NUL) });
  return new Set(result.stdout.split(NUL).filter(Boolean));
}

// Two paths reaching one folder through a link would check the same app twice.
function uniqueByRealPath(root: string, folders: string[]): string[] {
  const seen = new Set<string>();
  return folders.filter((folder) => {
    const real = realpathSync(join(root, folder));
    if (seen.has(real)) return false;
    seen.add(real);
    return true;
  });
}

// Workspaces when the root declares them, otherwise every first-level folder with a package.json; the root counts when it has src/.
export async function discoverFolders(root: string): Promise<string[]> {
  const manifestPath = join(root, MANIFEST_FILE);
  const manifest = existsSync(manifestPath) ? parseJsonc(await readText(manifestPath)) : null;
  const patterns = workspacePatterns(manifest);
  const candidates = (patterns ? await expand(root, patterns) : await firstLevel(root)).filter((folder) => hasManifest(root, folder));
  const ignored = await gitIgnored(root, candidates);
  const isRootApp = manifest !== null && existsSync(join(root, 'src'));
  const folders = [...(isRootApp ? [ROOT_FOLDER] : []), ...candidates.filter((folder) => !ignored.has(folder)).sort()];
  return uniqueByRealPath(root, folders);
}

export function listedFolders(root: string, listed: string[]): { present: string[]; missing: string[] } {
  const present = listed.filter((folder) => hasManifest(root, folder));
  return { present: uniqueByRealPath(root, present), missing: listed.filter((folder) => !present.includes(folder)) };
}
