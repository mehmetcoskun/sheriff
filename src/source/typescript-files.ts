import type { App } from '#src/types';
import { projectFiles } from './project-files';

export const TYPESCRIPT_FILE = /\.[cm]?tsx?$/;

// Only a TypeScript app needs a tsconfig; a plain JavaScript tool has nothing to type-check or configure.
export async function hasTypeScript(app: App): Promise<boolean> {
  return (await projectFiles(app)).some((path) => TYPESCRIPT_FILE.test(path));
}
