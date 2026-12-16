import { existsSync } from 'node:fs';
import { readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { isRecord, parseJsoncChecked, type JsonValue } from '#src/source/parse-jsonc';
import type { Finding } from '#src/types';

const JSON_CONFIGS = ['knip.json', 'knip.jsonc', '.knip.json', '.knip.jsonc'];
const CODE_CONFIGS = ['knip.ts', 'knip.config.ts', 'knip.js', 'knip.config.js'];
const DEFAULT_CONFIG = join(import.meta.dirname, '..', '..', 'knip.default.json');
const MERGED_LISTS = ['ignore', 'ignoreDependencies', 'ignoreBinaries'];

// The arguments knip runs with, and a note when the app's own setting could not take sheriff's defaults in.
export type KnipSetup = { args: string[]; notes: Finding[] };

type Config = { [key: string]: JsonValue };

async function readObject(path: string): Promise<Config | null> {
  const { value, error } = parseJsoncChecked(await readFile(path, 'utf8'));
  return error === null && isRecord(value) ? value : null;
}

function merged(own: Config, defaults: Config): Config {
  const lists = MERGED_LISTS.map((key) => {
    const mine = own[key];
    const theirs = defaults[key];
    return [key, [...(Array.isArray(mine) ? mine : []), ...(Array.isArray(theirs) ? theirs : [])]];
  });
  return { ...own, ...Object.fromEntries(lists), includeEntryExports: true };
}

async function ownConfig(appDir: string, manifest: JsonValue): Promise<Config | string | null> {
  const file = JSON_CONFIGS.find((name) => existsSync(join(appDir, name)));
  if (file) return (await readObject(join(appDir, file))) ?? file;
  const inManifest = isRecord(manifest) ? manifest['knip'] : undefined;
  if (isRecord(inManifest)) return inManifest;
  return CODE_CONFIGS.find((name) => existsSync(join(appDir, name))) ?? null;
}

// The app may keep its own knip setting (R1.4); sheriff's ignores and includeEntryExports (R2.12) are added to it in a copy outside the app.
export async function knipSetup(appDir: string, manifest: JsonValue, scratch: string): Promise<KnipSetup> {
  const defaults = (await readObject(DEFAULT_CONFIG)) ?? {};
  const own = await ownConfig(appDir, manifest);
  // A setting written as code cannot be merged; it runs as written and sheriff's ignores apply to its results.
  if (typeof own === 'string')
    return { args: ['--include-entry-exports'], notes: [{ file: own, text: 'knip ayarı birleştirilemedi (kod ya da bozuk JSON); kendi hâliyle çalıştı' }] };
  const path = join(scratch, 'knip.json');
  await writeFile(path, JSON.stringify(own === null ? merged({}, defaults) : merged(own, defaults)));
  return { args: ['--config', path], notes: [] };
}
