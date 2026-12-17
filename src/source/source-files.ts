import type { App } from '#src/types';
import { projectFiles } from './project-files';

// Every module the parser reads: TypeScript, JavaScript and their ESM/CommonJS variants.
export const SOURCE_FILE = /\.[cm]?[jt]sx?$/;

// Paths come back relative to the app folder, e.g. `src/routes/index.tsx`.
export async function sourceFiles(app: App): Promise<string[]> {
  const files = await projectFiles(app);
  return files.filter((path) => SOURCE_FILE.test(path) && app.sourceDirs.some((dir) => path.startsWith(`${dir}/`)));
}
