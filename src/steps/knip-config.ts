import { existsSync } from 'node:fs';
import { writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { CONFIG_OPTION } from '#src/profile/setting-keys';
import { BUN, MANIFEST_FILE } from '#src/source/known-names';
import { isRecord, parseFileChecked, parseJsoncChecked, type JsonValue } from '#src/source/parse-jsonc';
import { readText } from '#src/source/read-text';
import { runCommand } from '#src/source/run-command';
import type { Finding } from '#src/types';

// Exports of entry files count too: an app's own entry is not a library's public surface.
const ENTRY_EXPORTS_FLAG = '--include-entry-exports';

const JSON_CONFIGS = ['knip.json', 'knip.jsonc', '.knip.json', '.knip.jsonc'];
const CODE_CONFIGS = ['knip.ts', 'knip.config.ts', 'knip.js', 'knip.config.js', 'knip.mts', 'knip.mjs'];
const DEFAULT_CONFIG = join(import.meta.dirname, '..', '..', 'knip.default.json');
const MERGED_LISTS = ['ignore', 'ignoreDependencies', 'ignoreBinaries'];
const ENTRY_EXPORTS = 'includeEntryExports';
const WORKSPACES = 'workspaces';
const IGNORED_DEPENDENCIES = 'ignoreDependencies';
const RULE_OFF = 'off';
const ERROR_LINE = /^\s*(error|\w*Error):/;
// Loads a knip setting written as code the way knip does, a function called, and prints its value; RegExps and functions as text.
const EVALUATE = [
  'const loaded = await import(process.argv[1]);',
  "let config = loaded.default ?? loaded; if (typeof config === 'function') config = await config();",
  "console.log(JSON.stringify(config, (key, value) => value instanceof RegExp ? String(value) : typeof value === 'function' ? '[function]' : value));",
].join('\n');

// The arguments knip runs with, findings for a setting that turns sheriff's checks off, notes on what the app's own setting excepts.
export type KnipSetup = { args: string[]; findings: Finding[]; notes: Finding[] };

type Config = { [key: string]: JsonValue };
type Own = { config: Config; file: string; isCode: boolean } | { problem: Finding } | null;

async function readObject(path: string): Promise<Config | null> {
  const { value, error } = parseFileChecked(path, await readText(path));
  return error === null && isRecord(value) ? value : null;
}

// Knip takes a single string where it takes a list; both are read as a list.
function shown(value: JsonValue): string {
  return typeof value === 'string' ? value : JSON.stringify(value);
}

function listOf(value: JsonValue | undefined): JsonValue[] {
  if (Array.isArray(value)) return value;
  return value === undefined || value === null ? [] : [value];
}

// Every workspace gets includeEntryExports too, since a workspace's own value wins over the top-level one in knip.
function withEntryExports(workspaces: JsonValue | undefined): JsonValue | undefined {
  if (!isRecord(workspaces)) return workspaces;
  return Object.fromEntries(Object.entries(workspaces).map(([name, value]) => [name, isRecord(value) ? { ...value, [ENTRY_EXPORTS]: true } : value]));
}

function merged(own: Config, defaults: Config): Config {
  const lists = MERGED_LISTS.map((key) => [key, [...listOf(own[key]), ...listOf(defaults[key])]]);
  const workspaces = withEntryExports(own[WORKSPACES]);
  return { ...own, ...Object.fromEntries(lists), [ENTRY_EXPORTS]: true, ...(workspaces === undefined ? {} : { [WORKSPACES]: workspaces }) };
}

// R2.12: a setting may add ignores, but not switch a kind of finding or entry exports off.
function disablingFindings(config: Config, file: string, isCode: boolean): Finding[] {
  const excluded = listOf(config['exclude']).map((kind) => `knip ayarı ${shown(kind)} denetimini kapatıyor (exclude)`);
  const included = listOf(config['include']);
  const only = included.length > 0 ? [`knip ayarı yalnız ${included.map(shown).join(', ')} denetimlerini açıyor (include)`] : [];
  const rules = isRecord(config['rules']) ? Object.entries(config['rules']).filter(([, level]) => level === RULE_OFF) : [];
  const off = rules.map(([kind]) => `knip ayarı ${kind} denetimini kapatıyor (rules)`);
  const workspaces = isRecord(config[WORKSPACES]) ? Object.values(config[WORKSPACES]) : [];
  const isEntryOff = [config, ...workspaces].some((part) => isRecord(part) && part[ENTRY_EXPORTS] === false);
  // A JSON setting is rewritten with the value forced; one written as code keeps its own value, which wins over the command line.
  const entry = isCode && isEntryOff ? [`knip ayarı ${ENTRY_EXPORTS} değerini kapatıyor`] : [];
  return [...excluded, ...only, ...off, ...entry].map((text) => ({ file, text }));
}

async function codeConfig(appDir: string, file: string): Promise<Own> {
  const { code, stdout, output } = await runCommand([BUN, '-e', EVALUATE, pathToFileURL(join(appDir, file)).href], appDir);
  const { value, error } = parseJsoncChecked(stdout.trim());
  // The runtime's own error line says why, ahead of the source excerpt it prints.
  const reason = output.split('\n').find((line) => ERROR_LINE.test(line)) ?? output.trim().split('\n')[0] ?? '';
  if (code !== 0 || error !== null || !isRecord(value)) return { problem: { file, text: `knip ayarı okunamadı: ${reason.trim()}` } };
  return { config: value, file, isCode: true };
}

async function ownConfig(appDir: string, manifest: JsonValue): Promise<Own> {
  const file = JSON_CONFIGS.find((name) => existsSync(join(appDir, name)));
  if (file) {
    const config = await readObject(join(appDir, file));
    return config ? { config, file, isCode: false } : { problem: { file, text: 'knip ayarı ayrıştırılamıyor' } };
  }
  const inManifest = isRecord(manifest) ? manifest['knip'] : undefined;
  if (isRecord(inManifest)) return { config: inManifest, file: MANIFEST_FILE, isCode: false };
  const code = CODE_CONFIGS.find((name) => existsSync(join(appDir, name)));
  return code ? codeConfig(appDir, code) : null;
}

// R6.2: a package the app loads at run time is excepted in its own knip setting, and the report says so.
function exceptionNotes(own: Own): Finding[] {
  if (own === null || 'problem' in own) return [];
  const workspaces = isRecord(own.config[WORKSPACES]) ? Object.entries(own.config[WORKSPACES]) : [];
  const parts: [string, JsonValue][] = [['', own.config], ...workspaces.map(([name, part]): [string, JsonValue] => [`, workspace ${name}`, part])];
  return parts.flatMap(([where, part]) =>
    isRecord(part)
      ? listOf(part[IGNORED_DEPENDENCIES]).map((name) => ({ file: own.file, text: `knip istisnası (ignoreDependencies${where}): ${shown(name)}` }))
      : [],
  );
}

// The app may keep its own knip setting (R1.4); sheriff's ignores and includeEntryExports (R2.12) are added to it in a copy outside the app.
export async function knipSetup(appDir: string, manifest: JsonValue, scratch: string): Promise<KnipSetup> {
  const defaults = (await readObject(DEFAULT_CONFIG)) ?? {};
  const own = await ownConfig(appDir, manifest);
  if (own !== null && 'problem' in own) return { args: [ENTRY_EXPORTS_FLAG], findings: [own.problem], notes: [] };
  const findings = own ? disablingFindings(own.config, own.file, own.isCode) : [];
  const notes = exceptionNotes(own);
  // A setting written as code runs as written, since its RegExps and functions do not survive a copy; sheriff's ignores apply to its results.
  if (own?.isCode) {
    const note = { file: own.file, text: 'knip ayarı kod biçiminde; sheriff varsayılanları eklenmeden kendi hâliyle çalıştı' };
    return { args: [ENTRY_EXPORTS_FLAG], findings, notes: [note, ...notes] };
  }
  const path = join(scratch, 'knip.json');
  await writeFile(path, JSON.stringify(merged(own?.config ?? {}, defaults)));
  return { args: [CONFIG_OPTION, path], findings, notes };
}
