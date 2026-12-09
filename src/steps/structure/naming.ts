import { basename, dirname } from 'node:path';
import type { Finding } from '#src/types';

const KEBAB_SEGMENT = /^[a-z0-9]+(-[a-z0-9]+)*$/;
// TanStack Router reads meaning from these characters ($param, _layout, __root, a.b nesting).
const ROUTE_SEGMENT = /^[_$]{0,2}[a-z0-9]*(-[a-z0-9]+)*$/;
const KNOWN_SUFFIXES = /\.(test|e2e-spec|spec|d)$/;
const ROUTES_FOLDER = 'routes';

export function isRouteFile(path: string): boolean {
  return path.split('/').includes(ROUTES_FOLDER);
}

function isUnderRoutes(folders: string[], index: number): boolean {
  return folders.slice(0, index).includes(ROUTES_FOLDER);
}

export function namingFindings(path: string): Finding[] {
  const folders = dirname(path)
    .split('/')
    .filter((folder) => folder !== '.');
  const badFolder = folders.find((folder, index) => !(isUnderRoutes(folders, index) ? ROUTE_SEGMENT : KEBAB_SEGMENT).test(folder));
  if (badFolder) return [{ file: path, text: `klasör adı küçük harf ve tireli olmalı: ${badFolder}` }];
  const fileSegments = basename(path)
    .replace(/\.tsx?$/, '')
    .replace(KNOWN_SUFFIXES, '')
    .split('.');
  const segmentPattern = isRouteFile(path) ? ROUTE_SEGMENT : KEBAB_SEGMENT;
  return fileSegments.every((segment) => segmentPattern.test(segment)) ? [] : [{ file: path, text: 'dosya adı küçük harf ve tireli olmalı' }];
}
