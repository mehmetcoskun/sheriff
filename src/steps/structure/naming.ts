import { basename, dirname } from 'node:path';
import type { Finding } from '#src/types';

const KEBAB_SEGMENT = /^[a-z0-9]+(-[a-z0-9]+)*$/;
// TanStack Router reads meaning from these characters ($param, _layout, __root, a.b nesting).
const ROUTE_SEGMENT = /^[_$]{0,2}[a-z0-9]*(-[a-z0-9]+)*$/;
// Expo Router and Next.js read meaning from (group), (a,b) shared groups, [param], [...rest], _layout and +not-found.
const APP_ROUTE_SEGMENT = /^(\([a-z0-9-]+(,[a-z0-9-]+)*\)|\[(\.\.\.)?[a-z][a-zA-Z0-9]*\]|[_+]?[a-z0-9]+(-[a-z0-9]+)*)$/;
const KNOWN_SUFFIXES = /\.(test|e2e-spec|spec|d)$/;
const ROUTES_FOLDER = 'routes';
const APP_ROUTES_PREFIX = 'src/app/';

const isAppRouteFile = (path: string): boolean => path.startsWith(APP_ROUTES_PREFIX);

export function isRouteFile(path: string): boolean {
  return path.split('/').includes(ROUTES_FOLDER) || isAppRouteFile(path);
}

function folderPattern(path: string, folders: string[], index: number): RegExp {
  if (folders.slice(0, index).includes(ROUTES_FOLDER)) return ROUTE_SEGMENT;
  // src/app itself is a plain folder; the segments below it are routes.
  if (isAppRouteFile(path) && index > 1) return APP_ROUTE_SEGMENT;
  return KEBAB_SEGMENT;
}

function filePattern(path: string): RegExp {
  if (isAppRouteFile(path)) return APP_ROUTE_SEGMENT;
  return isRouteFile(path) ? ROUTE_SEGMENT : KEBAB_SEGMENT;
}

export function namingFindings(path: string): Finding[] {
  const folders = dirname(path)
    .split('/')
    .filter((folder) => folder !== '.');
  const badFolder = folders.find((folder, index) => !folderPattern(path, folders, index).test(folder));
  if (badFolder) return [{ file: path, text: `klasör adı küçük harf ve tireli olmalı: ${badFolder}` }];
  const name = basename(path)
    .replace(/\.tsx?$/, '')
    .replace(KNOWN_SUFFIXES, '');
  // Only TanStack nests routes with dots; an app router name such as [...rest] is one segment.
  const fileSegments = isAppRouteFile(path) ? [name] : name.split('.');
  const segmentPattern = filePattern(path);
  return fileSegments.every((segment) => segmentPattern.test(segment)) ? [] : [{ file: path, text: 'dosya adı küçük harf ve tireli olmalı' }];
}
