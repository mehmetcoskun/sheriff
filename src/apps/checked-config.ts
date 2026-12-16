import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, parse } from 'node:path';
import { TSCONFIG_FILE } from '#src/source/known-names';
import type { App } from '#src/types';
import type { TsconfigProject } from './tsconfig-projects';

// A project with references would read its neighbours' build output; an overlay without references reads their source, whose folders lie outside the project's own rootDir.
export async function checkedConfig<Result>(app: App, project: TsconfigProject, check: (config: string) => Promise<Result>): Promise<Result> {
  if (project.references.length === 0) return check(project.path);
  const dir = await mkdtemp(join(tmpdir(), 'sheriff-tsconfig-'));
  try {
    const compilerOptions = { rootDir: parse(app.dir).root };
    await writeFile(join(dir, TSCONFIG_FILE), JSON.stringify({ extends: join(app.dir, project.path), compilerOptions, references: [] }));
    return await check(join(dir, TSCONFIG_FILE));
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
}
