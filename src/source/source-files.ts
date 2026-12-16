import type { App } from '#src/types';
import { projectFiles } from './project-files';

const SOURCE_FILE = /\.tsx?$/;

// Paths come back relative to the app folder, e.g. `src/routes/index.tsx`.
export async function sourceFiles(app: App): Promise<string[]> {
  const files = await projectFiles(app);
  return files.filter((path) => SOURCE_FILE.test(path) && app.sourceDirs.some((dir) => path.startsWith(`${dir}/`)));
}
