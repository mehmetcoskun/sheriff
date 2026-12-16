import { readdir } from 'node:fs/promises';
import { join, normalize } from 'node:path';
import { isRecord, parseJsonc, type JsonValue } from '#src/source/parse-jsonc';
import { readText } from '#src/source/read-text';
import type { Alias } from '#src/types';

const TSCONFIG_NAME = /^tsconfig(\..+)?\.json$/;
const WILDCARD = '*';

function firstTarget(targets: JsonValue | undefined): string {
  const [target] = Array.isArray(targets) ? targets : [targets];
  return typeof target === 'string' ? target : '';
}

function toAlias(key: string, target: string, base: string): Alias | null {
  // A target such as `./src/*.ts` still names the folder before its wildcard.
  const wildcardAt = target.indexOf(WILDCARD);
  if (!key.endsWith(WILDCARD) || wildcardAt === -1) return null;
  const folder = normalize(join(base, target.slice(0, wildcardAt))).replace(/\/$/, '');
  return { prefix: key.slice(0, -WILDCARD.length), target: folder === '.' ? '' : folder };
}

function aliasesOf(entries: { [key: string]: JsonValue }, base: string): Alias[] {
  return Object.entries(entries).flatMap(([key, targets]) => toAlias(key, firstTarget(targets), base) ?? []);
}

async function tsconfigAliases(dir: string): Promise<Alias[]> {
  const names = (await readdir(dir)).filter((name) => TSCONFIG_NAME.test(name)).sort();
  const perFile = await Promise.all(
    names.map(async (name) => {
      const config = parseJsonc(await readText(join(dir, name)));
      const options = isRecord(config) ? config['compilerOptions'] : undefined;
      const paths = isRecord(options) ? options['paths'] : undefined;
      const baseUrl = isRecord(options) && typeof options['baseUrl'] === 'string' ? options['baseUrl'] : '.';
      return isRecord(paths) ? aliasesOf(paths, baseUrl) : [];
    }),
  );
  return perFile.flat();
}

function packageImportAliases(manifest: JsonValue): Alias[] {
  const imports = isRecord(manifest) ? manifest['imports'] : undefined;
  if (!isRecord(imports)) return [];
  const flat = Object.fromEntries(Object.entries(imports).map(([key, value]) => [key, isRecord(value) ? (value['default'] ?? null) : value]));
  return aliasesOf(flat, '.');
}

// tsconfig comes first because it maps to source, while package.json imports may map to built output.
export async function detectAliases(dir: string, manifest: JsonValue): Promise<Alias[]> {
  const all = [...(await tsconfigAliases(dir)), ...packageImportAliases(manifest)];
  return all.filter((alias, index) => all.findIndex((other) => other.prefix === alias.prefix) === index);
}
