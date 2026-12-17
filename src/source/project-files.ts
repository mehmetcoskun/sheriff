import { existsSync } from 'node:fs';
import { join, matchesGlob } from 'node:path';
import { GENERATED_IGNORE } from '#src/apps/project-config';
import type { App } from '#src/types';
import { CACHED, EXCLUDE_STANDARD, LS_FILES, OTHERS } from './git-args';
import { GIT, NUL } from './known-names';
import { runCommand } from './run-command';

const SKIPPED_SEGMENT = 'node_modules';

function isIgnored(app: App, path: string): boolean {
  if (app.nestedApps.some((folder) => path.startsWith(`${folder}/`))) return true;
  return path.split('/').includes(SKIPPED_SEGMENT) || app.ignore.some((pattern) => matchesGlob(path, pattern));
}

// Files sheriff.json's own patterns take out of every step, shown in the report so an ignore never hides work silently.
export async function userIgnoredFiles(app: App): Promise<string[]> {
  const files = await gitFiles(app.dir);
  return files.filter((path) => !GENERATED_IGNORE.some((pattern) => matchesGlob(path, pattern)) && app.ignore.some((pattern) => matchesGlob(path, pattern)));
}

export async function gitFiles(dir: string): Promise<string[]> {
  const { code, stdout, output } = await runCommand([GIT, LS_FILES, '-z', CACHED, OTHERS, EXCLUDE_STANDARD, '--', '.'], dir);
  if (code !== 0) throw new Error(`git dosya listesi alınamadı: ${output.trim()}`);
  return stdout.split(NUL).filter(Boolean);
}

// Every step checks the same files: what git tracks or would add, minus generated code, sheriff.json ignores and nested apps. Paths are relative to the app.
export async function projectFiles(app: App): Promise<string[]> {
  const files = await gitFiles(app.dir);
  // A file deleted from disk but still in the index is not something to check.
  return files.filter((path) => !isIgnored(app, path) && existsSync(join(app.dir, path))).sort();
}
