import { existsSync, statSync } from 'node:fs';
import { dirname, join, relative } from 'node:path';
import { TSCONFIG_FILE } from '#src/source/known-names';
import { isRecord, parseJsonc, type JsonValue } from '#src/source/parse-jsonc';
import { readText } from '#src/source/read-text';

// `references` tells whether the project leans on other projects, which a single `tsc -p` cannot check without their build output.
export type TsconfigProject = { path: string; references: string[] };

export type TsconfigGraph = { projects: TsconfigProject[]; missing: string[] };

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
  return existsSync(target) && statSync(target).isDirectory() ? join(target, TSCONFIG_FILE) : target;
}

async function collect(file: string, seen: Set<string>, graph: TsconfigGraph): Promise<void> {
  if (seen.has(file)) return;
  seen.add(file);
  if (!existsSync(file)) {
    graph.missing.push(file);
    return;
  }
  const config = parseJsonc(await readText(file));
  const references = referencePaths(config).map((path) => referenceFile(file, path));
  if (hasOwnSources(config)) graph.projects.push({ path: file, references });
  for (const reference of references) await collect(reference, seen, graph);
}

// Every project `tsc -b` would build, and every reference that points nowhere, as paths relative to the app; null without tsconfig.json.
export async function tsconfigProjects(appDir: string): Promise<TsconfigGraph | null> {
  const rootFile = join(appDir, TSCONFIG_FILE);
  if (!existsSync(rootFile)) return null;
  const graph: TsconfigGraph = { projects: [], missing: [] };
  await collect(rootFile, new Set(), graph);
  return {
    projects: graph.projects.map((project) => ({ path: relative(appDir, project.path), references: project.references.map((file) => relative(appDir, file)) })),
    missing: graph.missing.map((file) => relative(appDir, file)),
  };
}
