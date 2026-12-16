import { existsSync, statSync } from 'node:fs';
import { readFile } from 'node:fs/promises';
import { dirname, join, relative } from 'node:path';
import { isRecord, parseJsonc, type JsonValue } from '#src/source/parse-jsonc';

const ROOT_CONFIG = 'tsconfig.json';
const CONFIG_FILE = 'tsconfig.json';

function referencePaths(config: JsonValue): string[] {
  const references = isRecord(config) ? config['references'] : undefined;
  if (!Array.isArray(references)) return [];
  return references.flatMap((reference) => (isRecord(reference) && typeof reference['path'] === 'string' ? [reference['path']] : []));
}

// A solution file (`"files": []` with references) compiles nothing itself; only its references hold source.
function hasOwnSources(config: JsonValue): boolean {
  if (!isRecord(config)) return true;
  const files = config['files'];
  const hasEmptyFiles = Array.isArray(files) && files.length === 0;
  return !hasEmptyFiles || config['include'] !== undefined;
}

function referenceFile(fromFile: string, path: string): string {
  const target = join(dirname(fromFile), path);
  return existsSync(target) && statSync(target).isDirectory() ? join(target, CONFIG_FILE) : target;
}

async function collect(file: string, seen: Set<string>): Promise<string[]> {
  if (seen.has(file) || !existsSync(file)) return [];
  seen.add(file);
  const config = parseJsonc(await readFile(file, 'utf8'));
  const nested = await Promise.all(referencePaths(config).map((path) => collect(referenceFile(file, path), seen)));
  return [...(hasOwnSources(config) ? [file] : []), ...nested.flat()];
}

// Every project `tsc -b` would build, as paths relative to the app; null when the app has no tsconfig.json at all.
export async function tsconfigProjects(appDir: string): Promise<string[] | null> {
  const rootFile = join(appDir, ROOT_CONFIG);
  if (!existsSync(rootFile)) return null;
  const files = await collect(rootFile, new Set());
  return files.map((file) => relative(appDir, file));
}
