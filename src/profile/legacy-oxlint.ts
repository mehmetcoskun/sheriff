import { existsSync, realpathSync } from 'node:fs';
import { basename, dirname, join, resolve } from 'node:path';
import { MANIFEST_FILE, SHERIFF_PACKAGE } from '#src/source/known-names';
import { readJsonObject } from '#src/source/read-json';
import { NODE_PROFILE, REACT_PROFILE } from './oxlint-profile';

// The old layout's patterns for what sheriff still leaves out itself (`**/gql/**`, `*.gen.ts`, `*.d.ts`); any other pattern would now be linted by sheriff, so it is the app's to move.
const GENERATED_FILE = /^[\w*.-]*\.(gen\.ts|d\.ts)$/;
const GENERATED_FOLDERS = new Set(['gql']);
const WILDCARD_SEGMENT = /^\*[\w*.]*$/;
const PROFILES = new Set([REACT_PROFILE, NODE_PROFILE]);

// The router override an earlier sheriff wrote for every `routes` folder; the generator now names the router's own folder.
export const LEGACY_ROUTE_OVERRIDE = { files: ['**/routes/**'], rules: { 'unicorn/filename-case': 'off' } };

export function isGeneratedPattern(pattern: string): boolean {
  const segments = pattern.split('/');
  const last = segments.at(-1) ?? '';
  if (GENERATED_FILE.test(last)) return true;
  const folder = segments.findIndex((segment) => GENERATED_FOLDERS.has(segment));
  return folder >= 0 && segments.slice(folder + 1).every((segment) => WILDCARD_SEGMENT.test(segment));
}

function realPath(path: string): string {
  return existsSync(path) ? realpathSync(path) : path;
}

// Any installed copy of sheriff counts, global or local, as long as the file is one of its app profiles.
export async function sheriffProfileOf(configDir: string, entry: string): Promise<string | null> {
  const file = realPath(resolve(configDir, entry));
  if (!PROFILES.has(basename(file))) return null;
  const manifest = await readJsonObject(join(dirname(file), MANIFEST_FILE));
  return manifest?.['name'] === SHERIFF_PACKAGE ? file : null;
}
