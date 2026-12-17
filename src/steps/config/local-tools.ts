import { existsSync } from 'node:fs';
import { join, relative } from 'node:path';
import { PRETTIER_IGNORE, type AppProfile } from '#src/profile/app-profile';
import { BUN_LOCK, DEPENDENCY_GROUPS, MANIFEST_FILE, SHERIFF_PACKAGE } from '#src/source/known-names';
import { isRecord, parseJsonc, type JsonValue } from '#src/source/parse-jsonc';
import { readText } from '#src/source/read-text';
import type { App, Finding } from '#src/types';
import { readJsonObject } from './read-json';

const DEV_GROUP = 'devDependencies';
const RUNTIME_GROUP = 'dependencies';
const SYNC_HINT = 'sheriff sync --write';

type Manifest = { [key: string]: JsonValue } | null;

function specIn(manifest: Manifest, group: string, name: string): string | null {
  const entries = manifest?.[group];
  const spec = isRecord(entries) ? entries[name] : undefined;
  return typeof spec === 'string' ? spec : null;
}

// KK 55: a tool is a development dependency; declared in another group it is either not installed for development or ships with the app.
function missingText(manifest: Manifest, name: string): string {
  const isElsewhere = DEPENDENCY_GROUPS.some((group) => group !== DEV_GROUP && specIn(manifest, group, name) !== null);
  return `yerel paket eksik: ${name}${isElsewhere ? `, ${DEV_GROUP} içinde olmalı` : ''} (${SYNC_HINT})`;
}

// The lockfile that installs the app: its own, or the one at the root it is a workspace of.
function lockFile(app: App, root: string): { path: string; scope: string } | null {
  const own = join(app.dir, BUN_LOCK);
  if (existsSync(own)) return { path: own, scope: '' };
  const shared = join(root, BUN_LOCK);
  return existsSync(shared) ? { path: shared, scope: relative(root, app.dir) } : null;
}

// bun.lock resolves each package to `name@version`; a workspace's own copy sits under its path when it differs from the hoisted one. The whole spec is compared, so an alias (`npm:other@…`) is another package.
function lockedSpec(lock: JsonValue, scopes: string[], name: string): string | null {
  const packages = isRecord(lock) ? lock['packages'] : undefined;
  if (!isRecord(packages)) return null;
  for (const key of [...scopes.map((scope) => `${scope}/${name}`), name]) {
    const entry = packages[key];
    const [spec] = Array.isArray(entry) ? entry : [];
    if (typeof spec === 'string') return spec;
  }
  return null;
}

function lockFindings(tool: { name: string; version: string }, spec: string | null): Finding[] {
  const wanted = `${tool.name}@${tool.version}`;
  if (spec === null) return [{ file: BUN_LOCK, text: `kilitte bulunamadı: ${tool.name} (${SYNC_HINT})` }];
  return spec === wanted ? [] : [{ file: BUN_LOCK, text: `kilitte farklı araç sürümü: ${tool.name} ${spec} (sheriff ${wanted}; ${SYNC_HINT})` }];
}

// The app's own lint and format run only when their tools are installed in the version sheriff checks with; TypeScript is the app's choice.
export async function localToolFindings(app: App, root: string, profile: AppProfile): Promise<Finding[]> {
  const manifest = await readJsonObject(join(app.dir, MANIFEST_FILE));
  const names = [...profile.tools.map((tool) => tool.name), ...(profile.typescript ? [profile.typescript] : [])];
  // Sheriff itself runs these tools for every app, so they are its runtime dependencies.
  const groups = manifest?.['name'] === SHERIFF_PACKAGE ? [RUNTIME_GROUP, DEV_GROUP] : [DEV_GROUP];
  const declaredSpec = (name: string): string | null => groups.map((group) => specIn(manifest, group, name)).find((spec) => spec !== null) ?? null;
  const missing = names.filter((name) => declaredSpec(name) === null).map((name) => ({ file: MANIFEST_FILE, text: missingText(manifest, name) }));
  const declared = profile.tools.filter((tool) => declaredSpec(tool.name) !== null);
  const ranges = declared.flatMap((tool) => {
    const spec = declaredSpec(tool.name);
    return spec === tool.version
      ? []
      : [{ file: MANIFEST_FILE, text: `araç sürümü tam yazılmalı: ${tool.name} ${spec ?? ''} (sheriff ${tool.version}; ${SYNC_HINT})` }];
  });
  const lock = lockFile(app, root);
  if (!lock) return [...missing, ...ranges];
  const locked = parseJsonc(await readText(lock.path));
  const name = typeof manifest?.['name'] === 'string' ? manifest['name'] : null;
  const scopes = [lock.scope, ...(name ? [name] : [])].filter(Boolean);
  return [...missing, ...ranges, ...declared.flatMap((tool) => lockFindings(tool, lockedSpec(locked, scopes, tool.name)))];
}

// The app's own `lint` and `format` read what sheriff reads only through the generated scripts and ignore list.
export async function localScriptFindings(app: App, profile: AppProfile): Promise<Finding[]> {
  const manifest = await readJsonObject(join(app.dir, MANIFEST_FILE));
  const scripts = isRecord(manifest?.['scripts']) ? manifest['scripts'] : {};
  const changed = Object.entries(profile.scripts).flatMap(([name, command]) => {
    const own = scripts[name];
    return own === command
      ? []
      : [
          {
            file: MANIFEST_FILE,
            text: `yerel betik profilden farklı: ${name} = ${own === undefined ? 'yok' : JSON.stringify(own)} (sheriff: ${JSON.stringify(command)}; ${SYNC_HINT})`,
          },
        ];
  });
  const ignorePath = join(app.dir, PRETTIER_IGNORE);
  const ignoreText = existsSync(ignorePath) ? await readText(ignorePath) : null;
  const ignore = ignoreText === profile.prettierIgnore ? [] : [{ file: PRETTIER_IGNORE, text: `${PRETTIER_IGNORE} profilden farklı (${SYNC_HINT})` }];
  return [...changed, ...ignore];
}
