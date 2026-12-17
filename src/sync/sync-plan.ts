import { existsSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { format } from 'prettier';
import { appProfile, PRETTIER_CONFIG, PRETTIER_IGNORE } from '#src/profile/app-profile';
import { LEGACY_PRETTIER_CONFIG, readLegacyPrettier } from '#src/profile/legacy-prettier';
import type { JsonObject } from '#src/profile/oxlint-profile';
import { TAILWIND_CONFIG, TAILWIND_STYLESHEET } from '#src/profile/prettier-profile';
import { DEPENDENCY_GROUPS, MANIFEST_FILE, OXLINT_CONFIG } from '#src/source/known-names';
import { isRecord, parseJsonc } from '#src/source/parse-jsonc';
import { readText } from '#src/source/read-text';
import type { App } from '#src/types';
import { lostOxlintSettings, lostSettings } from './kept-settings';

// A file the sync writes: its text now (null when absent) and the text it should have.
export type FileChange = { file: string; current: string | null; next: string };

// What `sheriff sync` would do for one app; `blocked` lists what it refuses to decide for the app, so nothing is written there.
export type SyncPlan = {
  app: App;
  files: FileChange[];
  removals: string[];
  packages: string[];
  scripts: [string, string][];
  blocked: string[];
};

// Every other place Prettier would read a setting from, which would win over or sit beside the generated file.
const OTHER_PRETTIER = /^(\.prettierrc(\.(ya?ml|json5|toml|[cm]?[jt]s))?|prettier\.config\.[cm]?[jt]s)$/;
const LEGACY_KEYS = new Set([TAILWIND_STYLESHEET, TAILWIND_CONFIG]);
const JSON_OPTIONS = { parser: 'json', printWidth: 160, tabWidth: 2, useTabs: false, endOfLine: 'lf' } as const;

// The generated settings are written as Prettier writes JSON, so sheriff's own format check finds them formatted.
async function settingsText(value: JsonObject): Promise<string> {
  return format(JSON.stringify(value), JSON_OPTIONS);
}

async function readIfPresent(path: string): Promise<string | null> {
  return existsSync(path) ? readText(path) : null;
}

function asObject(text: string | null): JsonObject | null {
  const value = text === null ? null : parseJsonc(text);
  return isRecord(value) ? value : null;
}

async function legacyBlocks(app: App): Promise<{ blocked: string[]; removals: string[] }> {
  const legacy = await readLegacyPrettier(app.dir);
  if (legacy === null) return { blocked: [], removals: [] };
  if (!legacy.shape || !legacy.kind) return { blocked: [`${LEGACY_PRETTIER_CONFIG} sheriff'in eski biçiminde değil; içeriği elle taşınmalı`], removals: [] };
  const extra = [...legacy.shape.keys.keys()].filter((key) => !LEGACY_KEYS.has(key));
  const blocked = extra.map((key) => `${LEGACY_PRETTIER_CONFIG}: ${key} profilde yok`);
  return { blocked, removals: blocked.length === 0 ? [LEGACY_PRETTIER_CONFIG] : [] };
}

async function otherPrettierBlocks(app: App): Promise<string[]> {
  const files = readdirSync(app.dir).filter((name) => OTHER_PRETTIER.test(name) && name !== PRETTIER_CONFIG && name !== LEGACY_PRETTIER_CONFIG);
  const manifest = asObject(await readText(join(app.dir, MANIFEST_FILE)));
  const inManifest = manifest?.['prettier'] === undefined ? [] : [`${MANIFEST_FILE}#prettier`];
  return [...files, ...inManifest].map((name) => `ikinci prettier ayarı elle kaldırılmalı: ${name}`);
}

function declaredSpec(manifest: JsonObject | null, name: string): string | null {
  for (const group of DEPENDENCY_GROUPS) {
    const entries = manifest?.[group];
    const spec = isRecord(entries) ? entries[name] : undefined;
    if (typeof spec === 'string') return spec;
  }
  return null;
}

// Tools are pinned to the version sheriff checks with; TypeScript is the app's own and only has to be there.
function packageChanges(manifest: JsonObject | null, tools: { name: string; version: string }[], typescript: string | null): string[] {
  const pinned = tools.filter((tool) => declaredSpec(manifest, tool.name) !== tool.version).map((tool) => `${tool.name}@${tool.version}`);
  const isTypescriptMissing = typescript !== null && declaredSpec(manifest, typescript) === null;
  return [...pinned, ...(isTypescriptMissing ? [typescript] : [])];
}

export async function syncPlan(app: App): Promise<SyncPlan> {
  const profile = await appProfile(app);
  const read = (file: string): Promise<string | null> => readIfPresent(join(app.dir, file));
  const [oxlintText, prettierText, ignoreText, manifestText] = await Promise.all([
    read(OXLINT_CONFIG),
    read(PRETTIER_CONFIG),
    read(PRETTIER_IGNORE),
    read(MANIFEST_FILE),
  ]);
  const oxlint = asObject(oxlintText);
  const prettier = asObject(prettierText);
  const legacy = await legacyBlocks(app);
  const lost = [
    ...(oxlint ? (await lostOxlintSettings(oxlint, profile.oxlint, app.dir)).map((text) => `${OXLINT_CONFIG}: ${text}`) : []),
    ...(prettier ? lostSettings(prettier, profile.prettier).map((text) => `${PRETTIER_CONFIG}: ${text}`) : []),
  ];
  const wanted: FileChange[] = [
    { file: OXLINT_CONFIG, current: oxlintText, next: await settingsText(profile.oxlint) },
    { file: PRETTIER_CONFIG, current: prettierText, next: await settingsText(profile.prettier) },
    { file: PRETTIER_IGNORE, current: ignoreText, next: profile.prettierIgnore },
  ];
  const manifest = asObject(manifestText);
  return {
    app,
    files: wanted.filter((change) => change.current !== change.next),
    removals: legacy.removals,
    packages: packageChanges(manifest, profile.tools, profile.typescript),
    scripts: Object.entries(profile.scripts).filter(([name, command]) => app.scripts[name] !== command),
    blocked: [...profile.problems, ...legacy.blocked, ...(await otherPrettierBlocks(app)), ...lost],
  };
}

export function isUpToDate(plan: SyncPlan): boolean {
  return plan.files.length === 0 && plan.removals.length === 0 && plan.packages.length === 0 && plan.scripts.length === 0 && plan.blocked.length === 0;
}
