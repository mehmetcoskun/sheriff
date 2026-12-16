import { existsSync, readFileSync } from 'node:fs';
import { dirname, join, relative } from 'node:path';
import { satisfies, validRange } from 'semver';
import { MANIFEST_FILE, NODE_MODULES } from './known-names';
import { isRecord, parseJsonc } from './parse-jsonc';

// An app may use its own copy of a tool or the one hoisted to the project root, so the search stops at the root.
function findUp(appDir: string, root: string, path: string): string | null {
  for (let dir = appDir; ; dir = dirname(dir)) {
    const candidate = join(dir, NODE_MODULES, path);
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

function installedDependencies(appDir: string): [string, string][] {
  const path = join(appDir, MANIFEST_FILE);
  const manifest = existsSync(path) ? parseJsonc(readFileSync(path, 'utf8')) : null;
  return INSTALLED_GROUPS.flatMap((group) => {
    const entries = isRecord(manifest) ? manifest[group] : undefined;
    return isRecord(entries) ? Object.entries(entries).map(([name, range]): [string, string] => [name, typeof range === 'string' ? range : '']) : [];
  });
}

type Installed = { version: string | null } | { problem: string };

// An unreadable manifest is a finding of its own, not a crash of the whole run.
function installedVersion(manifestPath: string): Installed {
  try {
    const manifest = parseJsonc(readFileSync(manifestPath, 'utf8'));
    const version = isRecord(manifest) ? manifest['version'] : null;
    return { version: typeof version === 'string' ? version : null };
  } catch (error) {
    return { problem: error instanceof Error && 'code' in error ? String(error.code) : String(error) };
  }
}

// Absent, unreadable or outside its semver range (pre-releases as semver itself allows); workspace:, github: or file: only need to exist.
function installProblem(appDir: string, root: string, [name, range]: [string, string]): string | null {
  const manifestPath = findUp(appDir, root, join(name, MANIFEST_FILE));
  if (manifestPath === null) return name;
  const installed = installedVersion(manifestPath);
  if ('problem' in installed) return `${name} (package.json okunamadı: ${installed.problem})`;
  if (validRange(range) === null) return null;
  if (installed.version === null) return `${name} (bozuk kurulum)`;
  return satisfies(installed.version, range) ? null : `${name} (kurulu ${installed.version}, istenen ${range})`;
}

// Each declared package must resolve from the app as far up as the project root, in a version its range allows; a node_modules folder alone may hold someone else's packages.
export function missingDependencies(appDir: string, root: string): string[] {
  return installedDependencies(appDir).flatMap((entry) => installProblem(appDir, root, entry) ?? []);
}
