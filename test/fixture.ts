import { mkdir, mkdtemp, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { GENERATED_IGNORE } from '#src/apps/project-config';
import { parseText, type ParsedSource } from '#src/source/parse-source';
import type { App } from '#src/types';

export async function makeProject(files: Record<string, string>): Promise<string> {
  const dir = await mkdtemp(join(tmpdir(), 'sheriff-test-'));
  await Promise.all(
    Object.entries(files).map(async ([path, text]) => {
      await mkdir(dirname(join(dir, path)), { recursive: true });
      await writeFile(join(dir, path), text);
    }),
  );
  return dir;
}

export function makeApp(dir: string, overrides: Partial<App> = {}): App {
  return { name: 'web', dir, sourceDirs: ['src'], hasReact: true, localesDir: null, aliases: [], ignore: GENERATED_IGNORE, scripts: [], ...overrides };
}

export function parse(path: string, lines: string[]): ParsedSource {
  return parseText(path, lines.join('\n'));
}
