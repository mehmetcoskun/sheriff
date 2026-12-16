import { constants, existsSync } from 'node:fs';
import { copyFile, mkdir, mkdtemp, realpath, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join, relative } from 'node:path';
import { CACHED, EXCLUDE_STANDARD, LS_FILES, OTHERS, REV_PARSE } from './git-args';
import { git, linkIgnored } from './index-snapshot';
import { NUL } from './known-names';

async function copyAll(top: string, copy: string, left: Set<string>): Promise<void> {
  const listed = await git([LS_FILES, '-z', CACHED, OTHERS, EXCLUDE_STANDARD], top);
  const files = listed.split(NUL).filter((path) => path && !left.has(path) && existsSync(join(top, path)));
  for (const path of files) {
    await mkdir(dirname(join(copy, path)), { recursive: true });
    // A clone costs nothing on copy-on-write disks and falls back to a plain copy elsewhere.
    await copyFile(join(top, path), join(copy, path), constants.COPYFILE_FICLONE);
  }
}

// A tool that finds files on its own and cannot be told to skip some runs on a copy of the repository without them; `left` is relative to the app.
export async function withoutFiles<Result>(appDir: string, left: string[], run: (dir: string) => Promise<Result>): Promise<Result> {
  if (left.length === 0) return run(appDir);
  const top = await git([REV_PARSE, '--show-toplevel'], appDir);
  const appPath = relative(await realpath(top), await realpath(appDir));
  const copy = await mkdtemp(join(tmpdir(), 'sheriff-copy-'));
  try {
    await copyAll(top, copy, new Set(left.map((path) => join(appPath, path))));
    await linkIgnored(top, copy);
    return await run(join(copy, appPath));
  } finally {
    await rm(copy, { recursive: true, force: true });
  }
}
