import { existsSync } from 'node:fs';
import { join, relative } from 'node:path';
import type { App } from '#src/types';
import { BUN_LOCK } from './known-names';
import { isRecord, parseJsonc, type JsonValue } from './parse-jsonc';
import { readText } from './read-text';

// The lockfile that installs the app: its own, or the one at the root it is a workspace of.
function lockFile(app: App, root: string): { path: string; scope: string } | null {
  const own = join(app.dir, BUN_LOCK);
  if (existsSync(own)) return { path: own, scope: '' };
  const shared = join(root, BUN_LOCK);
  return existsSync(shared) ? { path: shared, scope: relative(root, app.dir) } : null;
}

// The lock that installs the app, read with the app's own scopes: its folder in a workspace and its package name.
export async function appLock(app: App, root: string, manifest: { [key: string]: JsonValue } | null): Promise<{ lock: JsonValue; scopes: string[] } | null> {
  const found = lockFile(app, root);
  if (found === null) return null;
  const name = typeof manifest?.['name'] === 'string' ? manifest['name'] : null;
  return { lock: parseJsonc(await readText(found.path)), scopes: [found.scope, ...(name ? [name] : [])].filter(Boolean) };
}

// bun.lock resolves each package to `name@version`; a workspace's own copy sits under its path when it differs from the hoisted one. The whole spec is compared, so an alias (`npm:other@…`) is another package.
export function lockedSpec(lock: JsonValue, scopes: string[], name: string): string | null {
  const packages = isRecord(lock) ? lock['packages'] : undefined;
  if (!isRecord(packages)) return null;
  for (const key of [...scopes.map((scope) => `${scope}/${name}`), name]) {
    const entry = packages[key];
    const [spec] = Array.isArray(entry) ? entry : [];
    if (typeof spec === 'string') return spec;
  }
  return null;
}
