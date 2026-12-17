import { existsSync } from 'node:fs';
import { join, relative } from 'node:path';
import type { AppProfile } from '#src/profile/app-profile';
import { BUN_LOCK, DEPENDENCY_GROUPS, MANIFEST_FILE } from '#src/source/known-names';
import { isRecord, parseJsonc, type JsonValue } from '#src/source/parse-jsonc';
import { readText } from '#src/source/read-text';
import type { App, Finding } from '#src/types';
import { readJsonObject } from './read-json';

const VERSION_SEPARATOR = '@';

function isDeclared(manifest: { [key: string]: JsonValue } | null, name: string): boolean {
  return DEPENDENCY_GROUPS.some((group) => {
    const entries = manifest?.[group];
    return isRecord(entries) && typeof entries[name] === 'string';
  });
}

// The lockfile that installs the app: its own, or the one at the root it is a workspace of.
function lockFile(app: App, root: string): { path: string; scope: string } | null {
  const own = join(app.dir, BUN_LOCK);
  if (existsSync(own)) return { path: own, scope: '' };
  const shared = join(root, BUN_LOCK);
  return existsSync(shared) ? { path: shared, scope: relative(root, app.dir) } : null;
}

// bun.lock names each package `name@version`; a workspace's own copy sits under its path when it differs from the hoisted one.
function lockedVersion(lock: JsonValue, scopes: string[], name: string): string | null {
  const packages = isRecord(lock) ? lock['packages'] : undefined;
  if (!isRecord(packages)) return null;
  for (const key of [...scopes.map((scope) => `${scope}/${name}`), name]) {
    const entry = packages[key];
    const [spec] = Array.isArray(entry) ? entry : [];
    if (typeof spec === 'string') return spec.slice(spec.lastIndexOf(VERSION_SEPARATOR) + 1);
  }
  return null;
}

// The app's own lint and format run only when their tools are installed in the version sheriff checks with; TypeScript is the app's choice.
export async function localToolFindings(app: App, root: string, profile: AppProfile): Promise<Finding[]> {
  const manifest = await readJsonObject(join(app.dir, MANIFEST_FILE));
  const names = [...profile.tools.map((tool) => tool.name), ...(profile.typescript ? [profile.typescript] : [])];
  const missing = names
    .filter((name) => !isDeclared(manifest, name))
    .map((name) => ({ file: MANIFEST_FILE, text: `yerel paket eksik: ${name} (sheriff sync --write)` }));
  const lock = lockFile(app, root);
  if (!lock) return missing;
  const locked = parseJsonc(await readText(lock.path));
  const name = typeof manifest?.['name'] === 'string' ? manifest['name'] : null;
  const scopes = [lock.scope, ...(name ? [name] : [])].filter(Boolean);
  const drifted = profile.tools.flatMap((tool) => {
    const version = isDeclared(manifest, tool.name) ? lockedVersion(locked, scopes, tool.name) : null;
    return version !== null && version !== tool.version
      ? [{ file: BUN_LOCK, text: `kilitte farklı araç sürümü: ${tool.name} ${version} (sheriff ${tool.version}; sheriff sync --write)` }]
      : [];
  });
  return [...missing, ...drifted];
}
