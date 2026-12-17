import { existsSync, lstatSync } from 'node:fs';
import { join } from 'node:path';
import { gt, valid } from 'semver';
import { appProfile, PRETTIER_CONFIG, PRETTIER_IGNORE, type AppProfile } from '#src/profile/app-profile';
import { LEGACY_PRETTIER_CONFIG, readLegacyPrettier } from '#src/profile/legacy-prettier';
import type { JsonObject } from '#src/profile/oxlint-profile';
import { ASTRO_SORTER_FILE, ASTRO_SORTER_HEADER, TAILWIND_CONFIG, TAILWIND_STYLESHEET } from '#src/profile/prettier-profile';
import { settingsText } from '#src/profile/settings-text';
import { sheriffVersion } from '#src/profile/tool-versions';
import { appLock, lockedSpec } from '#src/source/bun-lock';
import { specIn, specInGroups } from '#src/source/dependency-spec';
import { isAnchoredPattern, isIgnoredPath } from '#src/source/ignore-match';
import { BUN_LOCK, DEPENDENCY_GROUPS, DEV_GROUP, MANIFEST_FILE, NOT_FORMATTED, OXLINT_CONFIG, SHERIFF_PACKAGE } from '#src/source/known-names';
import { hasComments } from '#src/source/parse-jsonc';
import { readConfigObject } from '#src/source/read-json';
import { readText } from '#src/source/read-text';
import { secondSources } from '#src/steps/config/second-sources';
import type { App } from '#src/types';
import { lostOxlintSettings, lostSettings } from './kept-settings';

// A file the sync writes: its text now (null when absent) and the text it should have.
export type FileChange = { file: string; current: string | null; next: string };

// What `sheriff sync` would do for one app; `blocked` lists what it refuses to decide for the app, so nothing is written there.
export type SyncPlan = {
  app: App;
  files: FileChange[];
  removals: string[];
  // Tools declared in another group than devDependencies; bun moves a package only when it is removed first.
  moved: string[];
  packages: string[];
  // A package only in peerDependencies: `bun add -d` rewrites the peer entry in place, so its dev copy is set in the manifest and installed.
  peerCopies: [string, string][];
  scripts: [string, string][];
  // A pinned tool the app had in a newer version: shown, never a block.
  downgrades: string[];
  blocked: string[];
};

const LEGACY_KEYS = new Set([TAILWIND_STYLESHEET, TAILWIND_CONFIG]);
// The scripts sheriff itself wrote before, computed for this very app: lint read its source folders in order (`.` without any); sync may replace exactly these, never a script of the app's own or one whose folders have changed since.
function sheriffScripts(app: App): Record<string, string> {
  const folders = app.sourceDirs.length > 0 ? app.sourceDirs.join(' ') : '.';
  return { lint: `oxlint --type-aware --deny-warnings ${folders}`, format: 'prettier --write .' };
}
const PEER_GROUP = 'peerDependencies';
// Groups a tool is moved out of: what the app installs for itself. A peer dependency is a promise to the app's users and stays.
const INSTALLED_GROUPS = ['dependencies', 'optionalDependencies'];
const IGNORE_COMMENT = /^\s*(#|$)/;

async function readIfPresent(path: string): Promise<string | null> {
  return existsSync(path) ? readText(path) : null;
}

// A settings file sync rewrites: absent, an object it can compare, or something else it must not write over.
async function readSetting(app: App, file: string): Promise<{ text: string | null; value: JsonObject | null; blocked: string[] }> {
  const path = join(app.dir, file);
  const text = await readIfPresent(path);
  if (text === null) return { text, value: null, blocked: [] };
  const value = await readConfigObject(path);
  if (typeof value !== 'string' && hasComments(text))
    return { text, value: null, blocked: [`${file} yorum içeriyor; sync yorumları korumaz, içeriği elle taşınmalı`] };
  if (typeof value !== 'string') return { text, value, blocked: [] };
  return { text, value: null, blocked: [`${file} okunamıyor ya da nesne değil (${value}); içeriği elle taşınmalı`] };
}

async function legacyBlocks(app: App): Promise<{ blocked: string[]; removals: string[] }> {
  const legacy = await readLegacyPrettier(app.dir);
  if (legacy === null) return { blocked: [], removals: [] };
  if (!legacy.shape || !legacy.kind) return { blocked: [`${LEGACY_PRETTIER_CONFIG} sheriff'in eski biçiminde değil; içeriği elle taşınmalı`], removals: [] };
  const extra = [...legacy.shape.keys.keys()].filter((key) => !LEGACY_KEYS.has(key));
  const blocked = extra.map((key) => `${LEGACY_PRETTIER_CONFIG}: ${key} profilde yok`);
  return { blocked, removals: blocked.length === 0 ? [LEGACY_PRETTIER_CONFIG] : [] };
}

// The same list the config step fails; the old `.prettierrc.mjs` is sync's own to remove.
async function otherSourceBlocks(app: App): Promise<string[]> {
  const sources = (await secondSources(app)).filter((file) => file !== LEGACY_PRETTIER_CONFIG);
  return sources.map((file) => `ikinci ayar kaynağı elle kaldırılmalı: ${file}`);
}

function installedSpec(manifest: JsonObject | null, name: string): string | null {
  return specInGroups(manifest, INSTALLED_GROUPS, name);
}

// Tools are pinned to the version sheriff checks with, in devDependencies; TypeScript is the app's own when present, and sheriff's tested version when missing.
type Pinned = { name: string; version: string };

function packageChanges(
  manifest: JsonObject | null,
  profile: AppProfile,
): { moved: string[]; packages: string[]; peerCopies: [string, string][]; added: Pinned[] } {
  // Sheriff itself runs these tools for every app, so in its own manifest they are runtime dependencies.
  if (manifest?.['name'] === SHERIFF_PACKAGE) return { moved: [], packages: [], peerCopies: [], added: [] };
  // A TypeScript missing from devDependencies keeps the version the app installs, else its peer range (what its users bring), else sheriff's tested one.
  const name = profile.typescript;
  const version = (found: string): string => installedSpec(manifest, found) ?? specIn(manifest, PEER_GROUP, found) ?? sheriffVersion(found);
  const missing = name === null || specIn(manifest, DEV_GROUP, name) !== null ? [] : [{ name, version: version(name) }];
  const pinned = profile.tools.filter((tool) => specIn(manifest, DEV_GROUP, tool.name) !== tool.version);
  const added = [...pinned, ...missing];
  const isPeerOnly = (tool: Pinned): boolean => installedSpec(manifest, tool.name) === null && specIn(manifest, PEER_GROUP, tool.name) !== null;
  return {
    moved: added.filter((tool) => installedSpec(manifest, tool.name) !== null).map((tool) => tool.name),
    packages: added.filter((tool) => !isPeerOnly(tool)).map((tool) => `${tool.name}@${tool.version}`),
    peerCopies: added.filter(isPeerOnly).map((tool) => [tool.name, tool.version]),
    added,
  };
}

const WHOLE_TREE = '/**';

// A pattern ending in `/**` takes everything under whatever its base names (`src/legacy/**`, `**/gql/**`), with the base tied to the app folder as the whole pattern was (`public/**` is the app's `/public`, not every `public`); no sample child is guessed, so a partial pattern (`src/legacy/s*`) never counts.
function takesTree(path: string, pattern: string): boolean {
  const base = pattern.endsWith(WHOLE_TREE) ? pattern.slice(0, -WHOLE_TREE.length) : '';
  return base !== '' && isIgnoredPath(path, [isAnchoredPattern(base) ? base : `/${base}`]);
}

// A slashless old line leaves out its name at any depth, so only a pattern that reaches every depth (slashless, or `**/…`) can stand for it.
const reachesEveryDepth = (pattern: string): boolean => !isAnchoredPattern(pattern) || pattern.startsWith('**/');

// A glob (`*`, `?`, `[`), a negation or an escape: such an old line is a pattern itself, and only the same line written again keeps it whole.
const GLOB_LINE = /[*?[\\]|^!/;

// A plain old line, a literal path, loses nothing when Prettier is never given its file, when a pattern leaves out the path itself, or when one provably takes its whole tree, at every depth the line reaches.
function isCovered(line: string, patterns: string[]): boolean {
  const path = line.replace(/^\/|\/$/g, '');
  const reaching = isAnchoredPattern(line) ? patterns : patterns.filter(reachesEveryDepth);
  return NOT_FORMATTED.test(path) || isIgnoredPath(path, reaching) || reaching.some((pattern) => takesTree(path, pattern));
}

// An ignore pattern or line the generator does not write is the app's own choice; sync never drops it silently, and never guesses what a glob line covers.
function ignoreBlocks(current: string | null, generated: string): string[] {
  const patterns = generated.split('\n').filter((line) => !IGNORE_COMMENT.test(line));
  const lines = (current ?? '').split(/\r?\n/).filter((line) => !IGNORE_COMMENT.test(line) && !patterns.includes(line));
  return lines.flatMap((line) => {
    if (GLOB_LINE.test(line)) return [`${PRETTIER_IGNORE}: ${line} glob içeriyor; sync kapsamını kanıtlayamaz, sheriff.json ignore'a aynen taşınmalı`];
    return isCovered(line, patterns) ? [] : [`${PRETTIER_IGNORE}: ${line} profilde yok; sheriff.json ignore'a taşınmalı`];
  });
}

// A script sheriff did not write is the app's own; sync shows it beside the generated one and leaves the change to the app.
function scriptChanges(app: App, profile: AppProfile): { scripts: [string, string][]; blocked: string[] } {
  const changed = Object.entries(profile.scripts).filter(([name, command]) => app.scripts[name] !== command);
  const previous = sheriffScripts(app);
  const isOwn = ([name]: [string, string]): boolean => {
    const current = app.scripts[name];
    return current === undefined || current === previous[name];
  };
  const blocked = changed
    .filter((script) => !isOwn(script))
    .map(([name, command]) => `betik ${name} sheriff'in değil: ${JSON.stringify(app.scripts[name] ?? '')} → ${JSON.stringify(command)}; elle değiştirilmeli`);
  return { scripts: changed.filter(isOwn), blocked };
}

// A file sync would write that is a symbolic link points at a file other apps may share; sync never writes through it, and one already up to date is left alone.
function linkBlocks(app: App, written: string[]): string[] {
  const isLink = (file: string): boolean => {
    try {
      return lstatSync(join(app.dir, file)).isSymbolicLink();
    } catch {
      return false;
    }
  };
  return written.filter(isLink).map((file) => `${file} sembolik bağlantı; sync bağlantının hedefine yazmaz, dosyayı elle gerçek dosyaya çevir`);
}

// The version the app has today, where there is proof of one: the lock's resolved version, or without a lock an exact version in the manifest; a range or an alias proves nothing.
async function currentVersion(app: App, root: string, manifest: JsonObject | null, name: string): Promise<string | null> {
  // Only a package the app declares is the app's; a lock entry of one it does not belongs to another package or workspace.
  const spec = specInGroups(manifest, DEPENDENCY_GROUPS, name);
  if (spec === null) return null;
  const appLocked = await appLock(app, root, manifest);
  if (appLocked === null) return valid(spec);
  const locked = lockedSpec(appLocked.lock, appLocked.scopes, name);
  return locked?.startsWith(`${name}@`) ? valid(locked.slice(name.length + 1)) : null;
}

async function downgradeLines(app: App, root: string, manifest: JsonObject | null, added: Pinned[]): Promise<string[]> {
  const current = await Promise.all(added.map((tool) => currentVersion(app, root, manifest, tool.name)));
  return added.flatMap((tool, index) => {
    const version = current[index];
    return version && valid(tool.version) && gt(version, tool.version) ? [`${tool.name} sürümü düşüyor: ${version} → ${tool.version}`] : [];
  });
}

export async function syncPlan(app: App, root: string): Promise<SyncPlan> {
  const profile = await appProfile(app);
  const read = (file: string): Promise<string | null> => readIfPresent(join(app.dir, file));
  const [oxlintFile, prettierFile, ignoreText, manifestFile] = await Promise.all([
    readSetting(app, OXLINT_CONFIG),
    readSetting(app, PRETTIER_CONFIG),
    read(PRETTIER_IGNORE),
    readConfigObject(join(app.dir, MANIFEST_FILE)),
  ]);
  // bun cannot add to a manifest it cannot read, and the scripts would be judged against nothing.
  const manifest = typeof manifestFile === 'string' ? null : manifestFile;
  const manifestBlocks = typeof manifestFile === 'string' ? [`${MANIFEST_FILE} okunamıyor ya da nesne değil (${manifestFile}); önce elle düzeltilmeli`] : [];
  const oxlint = oxlintFile.value;
  const prettier = prettierFile.value;
  const legacy = await legacyBlocks(app);
  const lost = [
    ...(oxlint ? (await lostOxlintSettings(oxlint, profile.oxlint, app.dir)).map((text) => `${OXLINT_CONFIG}: ${text}`) : []),
    ...(prettier ? lostSettings(prettier, profile.prettier).map((text) => `${PRETTIER_CONFIG}: ${text}`) : []),
  ];
  const wanted: FileChange[] = [
    { file: OXLINT_CONFIG, current: oxlintFile.text, next: await settingsText(profile.oxlint) },
    { file: PRETTIER_CONFIG, current: prettierFile.text, next: await settingsText(profile.prettier) },
    { file: PRETTIER_IGNORE, current: ignoreText, next: profile.prettierIgnore },
    ...(profile.astroSorter === null ? [] : [{ file: ASTRO_SORTER_FILE, current: await read(ASTRO_SORTER_FILE), next: profile.astroSorter }]),
  ];
  const packages = packageChanges(manifest, profile);
  const scripts = scriptChanges(app, profile);
  const unreadable = [...oxlintFile.blocked, ...prettierFile.blocked];
  const files = wanted.filter((change) => change.current !== change.next);
  const isBunRun = packages.packages.length > 0 || packages.moved.length > 0 || packages.peerCopies.length > 0 || scripts.scripts.length > 0;
  // The sorter sync wrote goes once the profile needs none (the app dropped Tailwind); a file of that name without sync's first line is the app's own.
  const sorter = profile.astroSorter === null ? await read(ASTRO_SORTER_FILE) : null;
  const removals = [...legacy.removals, ...(sorter?.startsWith(ASTRO_SORTER_HEADER) ? [ASTRO_SORTER_FILE] : [])];
  const written = [...files.map((change) => change.file), ...removals, ...(isBunRun ? [MANIFEST_FILE, BUN_LOCK] : [])];
  return {
    app,
    files,
    removals,
    moved: packages.moved,
    packages: packages.packages,
    peerCopies: packages.peerCopies,
    scripts: scripts.scripts,
    downgrades: await downgradeLines(app, root, manifest, packages.added),
    blocked: [
      ...linkBlocks(app, written),
      ...manifestBlocks,
      ...profile.problems,
      ...unreadable,
      ...legacy.blocked,
      ...(await otherSourceBlocks(app)),
      ...lost,
      ...ignoreBlocks(ignoreText, profile.prettierIgnore),
      ...scripts.blocked,
    ],
  };
}

export function isUpToDate(plan: SyncPlan): boolean {
  return (
    plan.files.length === 0 &&
    plan.removals.length === 0 &&
    plan.moved.length === 0 &&
    plan.packages.length === 0 &&
    plan.peerCopies.length === 0 &&
    plan.scripts.length === 0 &&
    plan.blocked.length === 0
  );
}
