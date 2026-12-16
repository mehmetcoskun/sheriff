import { basename, dirname } from 'node:path';
import type { Router } from '#src/apps/router';
import type { Finding } from '#src/types';
import { isRouteName } from './route-names';

const KEBAB_SEGMENT = /^[a-z0-9]+(-[a-z0-9]+)*$/;
// KK 13/29: a letter outside ASCII is named apart from case, since the fix is an English name, not a lower-case one.
const NON_ASCII = /\P{ASCII}/u;
const SOURCE_EXTENSION = /\.[cm]?[jt]sx?$/;
const KNOWN_SUFFIXES = /\.(test|e2e-spec|spec|d)$/;
const TANSTACK_FOLDER = 'routes';

// How many leading folders are plain before the router's grammar takes over, or null when the file is not under the router.
function routeStart(folders: string[], router: Router | null): number | null {
  if (!router) return null;
  if (router.root === null) {
    const index = folders.indexOf(TANSTACK_FOLDER);
    return index === -1 ? null : index + 1;
  }
  const root = router.root.split('/');
  return root.every((part, index) => folders[index] === part) ? root.length : null;
}

export function isRouteFile(path: string, router: Router | null): boolean {
  return routeStart(dirname(path).split('/'), router) !== null;
}

function fileName(path: string): string {
  return basename(path).replace(SOURCE_EXTENSION, '').replace(KNOWN_SUFFIXES, '');
}

// Outside the detected router every name is kebab-case; inside it the router's own grammar decides.
export function namingFindings(path: string, router: Router | null): Finding[] {
  const folders = dirname(path)
    .split('/')
    .filter((folder) => folder !== '.');
  const start = routeStart(folders, router);
  const isValid = (name: string, index: number, isFolder: boolean): boolean =>
    router && start !== null && index >= start ? isRouteName(router.kind, name, isFolder) : name.split('.').every((part) => KEBAB_SEGMENT.test(part));
  const foreignFolder = folders.find((folder) => NON_ASCII.test(folder));
  if (foreignFolder) return [{ file: path, text: `klasör adı İngilizce olmalı (ASCII dışı harf): ${foreignFolder}` }];
  if (NON_ASCII.test(fileName(path))) return [{ file: path, text: 'dosya adı İngilizce olmalı (ASCII dışı harf)' }];
  const badFolder = folders.find((folder, index) => !isValid(folder, index, true));
  if (badFolder) return [{ file: path, text: `klasör adı küçük harf ve tireli olmalı: ${badFolder}` }];
  return isValid(fileName(path), folders.length, false) ? [] : [{ file: path, text: 'dosya adı küçük harf ve tireli olmalı' }];
}
