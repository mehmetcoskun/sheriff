import { existsSync } from 'node:fs';
import { dirname, join, relative } from 'node:path';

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

// An app with dependencies needs a node_modules of its own or one hoisted to the project root.
export function isInstalled(app: { dir: string; dependencies: string[] }, root: string): boolean {
  return app.dependencies.length === 0 || findUp(app.dir, root, '') !== null;
}
