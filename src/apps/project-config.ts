import { existsSync } from 'node:fs';
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { isRecord, parseJsonc, type JsonValue } from '#src/source/parse-jsonc';

const CONFIG_FILE = 'sheriff.json';

// Generated code follows its generator's conventions, not ours.
export const GENERATED_IGNORE = ['**/gql/**', '**/*.gen.ts', '**/*.d.ts'];

export type ProjectConfig = { apps: string[] | null; ignore: string[] };

function strings(value: JsonValue | undefined): string[] {
  return Array.isArray(value) ? value.filter((item): item is string => typeof item === 'string') : [];
}

export async function readProjectConfig(root: string): Promise<ProjectConfig> {
  const path = join(root, CONFIG_FILE);
  if (!existsSync(path)) return { apps: null, ignore: GENERATED_IGNORE };
  const config = parseJsonc(await readFile(path, 'utf8'));
  if (!isRecord(config)) return { apps: null, ignore: GENERATED_IGNORE };
  const apps = Array.isArray(config['apps']) ? strings(config['apps']) : null;
  return { apps, ignore: [...GENERATED_IGNORE, ...strings(config['ignore'])] };
}
