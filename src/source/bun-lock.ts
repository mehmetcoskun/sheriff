import { existsSync } from 'node:fs';
import { join, relative } from 'node:path';
import type { App } from '#src/types';
import { BUN_LOCK } from './known-names';
import { isRecord, type JsonValue } from './parse-jsonc';

// The lockfile that installs the app: its own, or the one at the root it is a workspace of.
export function lockFile(app: App, root: string): { path: string; scope: string } | null {
  const own = join(app.dir, BUN_LOCK);
  if (existsSync(own)) return { path: own, scope: '' };
  const shared = join(root, BUN_LOCK);
  return existsSync(shared) ? { path: shared, scope: relative(root, app.dir) } : null;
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
