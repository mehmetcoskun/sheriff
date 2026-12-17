import { existsSync, statSync } from 'node:fs';
import { dirname, join, normalize } from 'node:path';
import { INDEX, RELATIVE } from '#src/source/known-names';
import type { Alias } from '#src/types';

// Takes an app-relative path as written after the alias and gives the app-relative file it loads, or null if none is found.
export type ModuleResolver = (target: string) => string | null;

const EXTENSIONS = ['.ts', '.tsx', '.mts', '.cts', '.d.ts', '.js', '.jsx', '.mjs', '.cjs', '.json'];
// TypeScript lets ESM code name the emitted file: `./a.js` loads `a.ts`.
const EMITTED: Record<string, string[]> = { '.js': ['.ts', '.tsx'], '.jsx': ['.tsx'], '.mjs': ['.mts'], '.cjs': ['.cts'] };
const EMITTED_EXTENSION = /\.[cm]?jsx?$/;

export const unresolved: ModuleResolver = () => null;

// The folder a root alias request lands in; the longest matching prefix decides, as TypeScript and bundlers do.
export function aliasTarget(request: string, aliases: Alias[]): string | null {
  const matching = aliases.filter((alias) => request.startsWith(alias.prefix));
  const [longest] = [...matching].sort((left, right) => right.prefix.length - left.prefix.length);
  return longest ? normalize(join(longest.target, request.slice(longest.prefix.length))) : null;
}

// The app path a request from a file names, relative or through an alias; null for a package.
export function requestPath(from: string, request: string, aliases: Alias[]): string | null {
  return RELATIVE.test(request) ? normalize(join(dirname(from), request)) : aliasTarget(request, aliases);
}

export function candidates(target: string): string[] {
  const emitted = EMITTED_EXTENSION.exec(target)?.[0] ?? '';
  const stem = target.slice(0, target.length - emitted.length);
  const sources = (EMITTED[emitted] ?? []).map((extension) => `${stem}${extension}`);
  return [
    target,
    ...sources,
    ...EXTENSIONS.map((extension) => `${target}${extension}`),
    ...EXTENSIONS.map((extension) => join(target, `${INDEX}${extension}`)),
  ];
}

// The file lookup bundlers and TypeScript share: the path itself, its source behind an emitted extension, an added extension, then the folder's index.
export function moduleResolver(appDir: string): ModuleResolver {
  return (target) => candidates(target).find((path) => existsSync(join(appDir, path)) && statSync(join(appDir, path)).isFile()) ?? null;
}
