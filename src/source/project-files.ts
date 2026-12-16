import { existsSync } from 'node:fs';
import { join, matchesGlob } from 'node:path';
import type { App } from '#src/types';
import { runCommand } from './run-command';

const NUL = '\u0000';
const SKIPPED_SEGMENT = 'node_modules';
const cache = new Map<string, Promise<string[]>>();

function isIgnored(app: App, path: string): boolean {
  return path.split('/').includes(SKIPPED_SEGMENT) || app.ignore.some((pattern) => matchesGlob(path, pattern));
}

async function gitFiles(dir: string): Promise<string[]> {
  const { code, stdout, output } = await runCommand(['git', 'ls-files', '-z', '--cached', '--others', '--exclude-standard', '--', '.'], dir);
  if (code !== 0) throw new Error(`git dosya listesi alınamadı: ${output.trim()}`);
  return stdout.split(NUL).filter(Boolean);
}

async function listFiles(app: App): Promise<string[]> {
  const files = await gitFiles(app.dir);
  // A file deleted from disk but still in the index is not something to check.
  return files.filter((path) => !isIgnored(app, path) && existsSync(join(app.dir, path))).sort();
}

// Every step checks the same files: what git tracks or would add, minus generated code and sheriff.json ignores. Paths are relative to the app.
export function projectFiles(app: App): Promise<string[]> {
  const key = `${app.dir}\n${app.ignore.join('\n')}`;
  const cached = cache.get(key);
  if (cached) return cached;
  const listed = listFiles(app);
  cache.set(key, listed);
  return listed;
}
