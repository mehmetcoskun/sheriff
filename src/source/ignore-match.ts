import { matchesGlob } from 'node:path';

// sheriff.json#ignore as .gitignore and .prettierignore read it: a trailing `/` names folders only, a leading or inner `/` ties it to the app's folder, otherwise it is a name at any depth; a left-out folder takes everything inside it.
function isMatch(path: string, pattern: string): boolean {
  const isFolderOnly = pattern.endsWith('/');
  const body = pattern.replace(/\/+$/, '');
  const isAnchored = body.includes('/');
  const glob = body.replace(/^\//, '');
  const segments = path.split('/');
  const lastIndex = isFolderOnly ? segments.length - 1 : segments.length;
  for (let index = 1; index <= lastIndex; index++) {
    const candidate = isAnchored ? segments.slice(0, index).join('/') : (segments[index - 1] ?? '');
    if (matchesGlob(candidate, glob)) return true;
  }
  return false;
}

export function isIgnoredPath(path: string, patterns: string[]): boolean {
  return patterns.some((pattern) => isMatch(path, pattern));
}
