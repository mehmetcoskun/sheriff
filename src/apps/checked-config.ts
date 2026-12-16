import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, parse } from 'node:path';
import type { TsconfigProject } from '#src/apps/tsconfig-projects';
import type { App } from '#src/types';

// A project with references would read its neighbours' build output; an overlay without references reads their source, whose folders lie outside the project's own rootDir.
export async function checkedConfig<Result>(app: App, project: TsconfigProject, check: (config: string) => Promise<Result>): Promise<Result> {
  if (project.references.length === 0) return check(project.path);
  const dir = await mkdtemp(join(tmpdir(), 'sheriff-tsconfig-'));
  try {
    const compilerOptions = { rootDir: parse(app.dir).root };
    await writeFile(join(dir, 'tsconfig.json'), JSON.stringify({ extends: join(app.dir, project.path), compilerOptions, references: [] }));
    return await check(join(dir, 'tsconfig.json'));
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
}
