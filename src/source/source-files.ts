import { readdir } from 'node:fs/promises';
import { join, matchesGlob } from 'node:path';
import type { App } from '#src/types';

const SOURCE_FILE = /\.tsx?$/;

function isIgnored(app: App, path: string): boolean {
  return app.ignore.some((pattern) => matchesGlob(path, pattern));
}

// Paths come back relative to the app folder, e.g. `src/routes/index.tsx`.
export async function sourceFiles(app: App): Promise<string[]> {
  const perDir = await Promise.all(
    app.sourceDirs.map(async (sourceDir) => {
      const entries = await readdir(join(app.dir, sourceDir), { recursive: true });
      return entries.map((entry) => join(sourceDir, entry)).filter((path) => SOURCE_FILE.test(path) && !path.includes('node_modules'));
    }),
  );
  return perDir
    .flat()
    .filter((path) => !isIgnored(app, path))
    .sort();
}
