import { readFile } from 'node:fs/promises';
import { limiter } from './limiter';

// A large app is read file by file through a bounded queue, so thousands of reads never open at once and hit the descriptor limit.
const OPEN_FILES = 64;
const reads = limiter(OPEN_FILES);

export function readText(path: string): Promise<string> {
  return reads(() => readFile(path, 'utf8'));
}
