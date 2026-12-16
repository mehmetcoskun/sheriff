import { existsSync } from 'node:fs';
import { join } from 'node:path';
import { PROJECT_CONFIG_FILE } from '#src/source/known-names';
import { isRecord, parseFileChecked, type JsonValue } from '#src/source/parse-jsonc';
import { readText } from '#src/source/read-text';
import type { Finding } from '#src/types';

const KNOWN_KEYS = new Set(['$schema', 'apps', 'ignore', 'externalNames']);
const LIST_KEYS = ['apps', 'ignore', 'externalNames'];

// Generated code follows its generator's conventions, not ours.
export const GENERATED_IGNORE = ['**/gql/**', '**/*.gen.ts', '**/*.d.ts'];

// `ignore` holds sheriff.json's own patterns; each app adds the generated-code ones.
export type ProjectConfig = { apps: string[] | null; ignore: string[]; externalNames: string[]; problems: Finding[] };

function isStringList(value: JsonValue | undefined): value is string[] {
  return Array.isArray(value) && value.every((item) => typeof item === 'string');
}

function problem(text: string): Finding {
  return { file: PROJECT_CONFIG_FILE, text };
}

function shapeProblems(config: Record<string, JsonValue>): Finding[] {
  const unknown = Object.keys(config).filter((key) => !KNOWN_KEYS.has(key));
  const malformed = LIST_KEYS.filter((key) => config[key] !== undefined && !isStringList(config[key]));
  return [...unknown.map((key) => problem(`bilinmeyen anahtar: ${key}`)), ...malformed.map((key) => problem(`${key} metin listesi olmalı`))];
}

// A typo in sheriff.json would otherwise quietly fall back to defaults and check less than intended.
export async function readProjectConfig(root: string): Promise<ProjectConfig> {
  const path = join(root, PROJECT_CONFIG_FILE);
  if (!existsSync(path)) return { apps: null, ignore: [], externalNames: [], problems: [] };
  const { value, error } = parseFileChecked(path, await readText(path));
  if (error !== null || !isRecord(value)) return { apps: null, ignore: [], externalNames: [], problems: [problem(`okunamıyor: ${error ?? 'nesne değil'}`)] };
  const apps = isStringList(value['apps']) ? value['apps'] : null;
  const ignore = isStringList(value['ignore']) ? value['ignore'] : [];
  const externalNames = isStringList(value['externalNames']) ? value['externalNames'] : [];
  return { apps, ignore, externalNames, problems: shapeProblems(value) };
}
