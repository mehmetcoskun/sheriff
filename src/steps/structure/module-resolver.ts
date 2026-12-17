import { existsSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { INDEX } from '#src/source/known-names';

// Takes an app-relative path as written after the alias and gives the app-relative file it loads, or null if none is found.
export type ModuleResolver = (target: string) => string | null;

const EXTENSIONS = ['.ts', '.tsx', '.mts', '.cts', '.d.ts', '.js', '.jsx', '.mjs', '.cjs', '.json'];
// TypeScript lets ESM code name the emitted file: `./a.js` loads `a.ts`.
const EMITTED: Record<string, string[]> = { '.js': ['.ts', '.tsx'], '.jsx': ['.tsx'], '.mjs': ['.mts'], '.cjs': ['.cts'] };
const EMITTED_EXTENSION = /\.[cm]?jsx?$/;

export const unresolved: ModuleResolver = () => null;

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
