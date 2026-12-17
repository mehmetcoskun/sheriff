import { existsSync } from 'node:fs';
import { readdir } from 'node:fs/promises';
import { join, relative } from 'node:path';
import { DEPENDENCY_GROUPS, MANIFEST_FILE, PROJECT_CONFIG_FILE } from '#src/source/known-names';
import { isRecord, parseJsonc, type JsonValue } from '#src/source/parse-jsonc';
import { readText } from '#src/source/read-text';
import type { App, Finding } from '#src/types';
import { detectAliases } from './aliases';
import { discoverFolders, listedFolders, ROOT_FOLDER } from './app-folders';
import { appIgnore, appPaths, caseOnlyIgnores, unmatchedIgnores } from './ignore-patterns';
import { readProjectConfig, type ProjectConfig } from './project-config';
import { detectRouter, type Router } from './router';

const SOURCE_DIRS = ['src', 'test'];
// Expo Router keeps its screens in a root app/ folder, which is source like src/.
const SKIPPED_FOLDER = 'node_modules';
const LOCALES_FOLDER = 'locales';
const REPO_ID = 'repo';

// notes: what is worth knowing but breaks no rule, such as an ignore pattern that leaves nothing out.
export type Discovery = { apps: App[]; problems: Finding[]; notes?: Finding[] };

function keysOf(value: JsonValue | undefined): string[] {
  return isRecord(value) ? Object.keys(value) : [];
}

function stringsOf(value: JsonValue | undefined): Record<string, string> {
  if (!isRecord(value)) return {};
  return Object.fromEntries(Object.entries(value).flatMap(([key, text]) => (typeof text === 'string' ? [[key, text]] : [])));
}

// Every locales folder of the app's sources, e.g. one per feature; a locales folder inside another belongs to the outer one.
async function findLocales(dir: string, sourceDirs: string[]): Promise<string[]> {
  const found: string[] = [];
  for (const sourceDir of sourceDirs) {
    const entries = await readdir(join(dir, sourceDir), { recursive: true, withFileTypes: true });
    const folders = entries
      .filter((entry) => entry.isDirectory() && entry.name === LOCALES_FOLDER)
      .map((entry) => relative(dir, join(entry.parentPath, entry.name)));
    found.push(...folders.filter((folder) => !folder.split('/').includes(SKIPPED_FOLDER)));
  }
  const sorted = found.sort();
  return sorted.filter((folder) => !sorted.some((outer) => outer !== folder && folder.startsWith(`${outer}/`)));
}

// The id is the folder relative to the root, so nested workspaces stay apart; it never collides with the repo-level results.
function appId(folder: string): string {
  return folder === REPO_ID ? `./${REPO_ID}` : folder;
}

// Without a configured folder every `routes` folder is a route root, so one beside `src` is source too.
const DEFAULT_ROUTES = 'routes';

// A router folder outside src, such as Expo's app/ or a TanStack routesDirectory of pages/, is source the router reads.
function withRouterRoot(sourceDirs: string[], router: Router | null): string[] {
  if (!router) return sourceDirs;
  const root = router.root ?? DEFAULT_ROUTES;
  if (root === '.' || sourceDirs.some((sourceDir) => root === sourceDir || root.startsWith(`${sourceDir}/`))) return sourceDirs;
  return [...sourceDirs, root];
}

async function loadApp(root: string, folder: string, config: ProjectConfig): Promise<App> {
  const dir = folder === ROOT_FOLDER ? root : join(root, folder);
  const manifest = parseJsonc(await readText(join(dir, MANIFEST_FILE)));
  const dependencies = isRecord(manifest) ? DEPENDENCY_GROUPS.flatMap((group) => keysOf(manifest[group])) : [];
  const candidates = withRouterRoot(SOURCE_DIRS, await detectRouter(dir, dependencies));
  const sourceDirs = candidates.filter((sourceDir) => existsSync(join(dir, sourceDir)));
  return {
    name: appId(folder),
    dir,
    sourceDirs,
    hasReact: dependencies.includes('react'),
    dependencies,
    localesDirs: await findLocales(dir, sourceDirs),
    aliases: await detectAliases(dir, manifest),
    ignore: appIgnore(folder, config.ignore),
    externalNames: config.externalNames,
    nestedApps: [],
    lintExceptions: config.lintExceptions.filter((exception) => exception.app === folder).map(({ rule, files, reason }) => ({ rule, files, reason })),
    scripts: isRecord(manifest) ? stringsOf(manifest['scripts']) : {},
  };
}

// Another app's folder below this one, as a path from this app: `.` holds `web`, `apps` holds `apps/admin` as `admin`.
function nestedFolders(folder: string, folders: string[]): string[] {
  const prefix = folder === ROOT_FOLDER ? '' : `${folder}/`;
  return folders.filter((other) => other !== folder && other !== ROOT_FOLDER && other.startsWith(prefix)).map((other) => other.slice(prefix.length));
}

export async function discoverApps(root: string): Promise<Discovery> {
  const config = await readProjectConfig(root);
  const listed = config.apps ? listedFolders(root, config.apps) : { present: await discoverFolders(root), missing: [] };
  const folders = await Promise.all(listed.present.map(async (folder) => ({ folder, app: await loadApp(root, folder, config) })));
  const apps = folders.map(({ folder, app }) => ({ ...app, nestedApps: nestedFolders(folder, listed.present) }));
  const paths = await appPaths(folders, config.ignore);
  const unmatched = unmatchedIgnores(paths, config.ignore);
  const caseOnly = caseOnlyIgnores(paths, config.ignore);
  const missing = listed.missing.map((folder) => ({ file: PROJECT_CONFIG_FILE, text: `listede var, bulunamadı: ${folder} (klasör ya da package.json yok)` }));
  const orphans = config.lintExceptions
    .filter((exception) => !listed.present.includes(exception.app))
    .map((exception) => ({ file: PROJECT_CONFIG_FILE, text: `lintExceptions uygulaması bulunamadı: ${exception.app}` }));
  const none = apps.length === 0 ? [{ file: MANIFEST_FILE, text: 'uygulama bulunamadı (package.json taşıyan klasör yok)' }] : [];
  return { apps, problems: [...config.problems, ...caseOnly, ...missing, ...orphans, ...none], notes: unmatched };
}
