import { dirname, join, normalize, relative } from 'node:path';
import type { ParsedSource } from '#src/source/parse-source';
import type { Alias, Finding } from '#src/types';
import { importSites, type ImportSite } from './import-requests';
import { unresolved, type ModuleResolver } from './module-resolver';

const PARENT = '..';
const SEPARATOR = '/';
const CURRENT = '.';
const RELATIVE = /^\.\.?(\/|$)/;

type ImportContext = { aliases: Alias[]; resolve: ModuleResolver };

function climbs(request: string): boolean {
  return request.split(SEPARATOR).includes(PARENT);
}

function appPath(from: string, request: string): string {
  return normalize(join(dirname(from), request));
}

function inside(path: string, folder: string): boolean {
  if (folder === CURRENT) return !path.startsWith(PARENT);
  return folder === '' || path === folder || path.startsWith(`${folder}${SEPARATOR}`);
}

// How a path inside the importing file's folder is written relative to it.
function ownFolderPath(folder: string, target: string): string {
  const rest = relative(folder, target);
  return rest === '' ? CURRENT : `./${rest}`;
}

// The alias whose folder holds the target most closely, written as the path it would become.
function aliasedPath(target: string, aliases: Alias[]): string | null {
  const holding = aliases.filter((alias) => inside(target, alias.target));
  const [closest] = [...holding].sort((left, right) => right.target.length - left.target.length);
  if (!closest) return null;
  const rest = closest.target === '' ? target : target.slice(closest.target.length + SEPARATOR.length);
  return `${closest.prefix}${rest}`;
}

function parentText(path: string, site: ImportSite, aliases: Alias[]): string {
  const target = appPath(path, site.request);
  // `./a/../b` climbs only to come back; the plain relative path says the same.
  if (RELATIVE.test(site.request) && inside(target, dirname(path)))
    return `üst klasöre çıkan import yerine ${ownFolderPath(dirname(path), target)} yazılmalı: ${site.request}`;
  const isPlainTarget = RELATIVE.test(site.request) && !target.startsWith(PARENT);
  const aliased = isPlainTarget ? aliasedPath(target, aliases) : null;
  if (aliased) return `üst klasöre çıkan import yerine ${aliased} yazılmalı: ${site.request}`;
  if (aliases.length === 0)
    return `üst klasöre çıkan import yerine kök takma adı (tsconfig paths ya da package.json imports, ör. @/*) tanımlanıp kullanılmalı: ${site.request}`;
  // No alias reaches the target, so suggesting one would send the reader nowhere.
  if (isPlainTarget) return `üst klasöre çıkan import; ${target} hiçbir takma adın klasöründe değil, ona bir takma ad tanımlanmalı: ${site.request}`;
  return `üst klasöre çıkan import yerine ${aliases.map((alias) => alias.prefix).join(' ya da ')} ile başlayan yol kullanılmalı: ${site.request}`;
}

// The folder a root alias request lands in; the longest matching prefix decides, as the resolver would.
function aliasTarget(request: string, aliases: Alias[]): string | null {
  const matching = aliases.filter((alias) => request.startsWith(alias.prefix));
  const [longest] = [...matching].sort((left, right) => right.prefix.length - left.prefix.length);
  return longest ? normalize(join(longest.target, request.slice(longest.prefix.length))) : null;
}

// The folder the module really lives in: an alias to a subfolder's index file reaches that subfolder, not this one.
function moduleFolder(target: string, folder: string, resolve: ModuleResolver): string {
  const resolved = resolve(target);
  if (resolved !== null) return dirname(resolved);
  return target === folder ? folder : dirname(target);
}

function sameFolderText(path: string, site: ImportSite, context: ImportContext): string | null {
  const target = aliasTarget(site.request, context.aliases);
  if (target === null) return null;
  const folder = dirname(path);
  if (moduleFolder(target, folder, context.resolve) !== folder) return null;
  return `aynı klasör ./ ile yazılmalı: ${site.request} yerine ${ownFolderPath(folder, target)}`;
}

// Climbing out of the folder hides where a module lives; a root alias says it, and the same folder is plainly ./.
export function importFindings(source: ParsedSource, aliases: Alias[], resolve: ModuleResolver = unresolved): Finding[] {
  const context = { aliases, resolve };
  return importSites(source).flatMap((site) => {
    const text = climbs(site.request) ? parentText(source.path, site, aliases) : sameFolderText(source.path, site, context);
    return text === null ? [] : [{ file: source.path, ...source.at(site.start), text }];
  });
}
