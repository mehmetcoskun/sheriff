import { existsSync, readFileSync } from 'node:fs';
import { dirname, join, relative } from 'node:path';
import { isRecord, parseJsonc } from './parse-jsonc';

// An app may use its own copy of a tool or the one hoisted to the project root, so the search stops at the root.
function findUp(appDir: string, root: string, path: string): string | null {
  for (let dir = appDir; ; dir = dirname(dir)) {
    const candidate = join(dir, 'node_modules', path);
    if (existsSync(candidate)) return candidate;
    if (relative(root, dir) === '' || dir === dirname(dir)) return null;
  }
}

export function appBin(appDir: string, root: string, name: string): string | null {
  return findUp(appDir, root, join('.bin', name));
}

export function appPackage(appDir: string, root: string, name: string): string | null {
  return findUp(appDir, root, name);
}

// What `bun install` puts in place; peer and optional packages may rightly be absent.
const INSTALLED_GROUPS = ['dependencies', 'devDependencies'];

function installedDependencies(appDir: string): string[] {
  const path = join(appDir, 'package.json');
  const manifest = existsSync(path) ? parseJsonc(readFileSync(path, 'utf8')) : null;
  return INSTALLED_GROUPS.flatMap((group) => {
    const entries = isRecord(manifest) ? manifest[group] : undefined;
    return isRecord(entries) ? Object.keys(entries) : [];
  });
}

// Each declared package must resolve from the app as far up as the project root; a node_modules folder alone may hold someone else's packages.
export function missingDependencies(appDir: string, root: string): string[] {
  return installedDependencies(appDir).filter((name) => findUp(appDir, root, join(name, 'package.json')) === null);
}
