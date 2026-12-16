import { mkdtemp } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';

// A fresh folder for a tool's working files, always absolute: a relative TMPDIR would point elsewhere once a tool runs in the app's folder.
export async function scratchDir(prefix: string): Promise<string> {
  return mkdtemp(join(resolve(tmpdir()), prefix));
}
