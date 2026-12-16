import { appendFile, copyFile, mkdir, mkdtemp, rm, symlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { DIRECTORY, EXCLUDE_STANDARD, LS_FILES, OTHERS, REV_PARSE } from './git-args';
import { GIT, NUL } from './known-names';
import { runCommand } from './run-command';

// Where a repository keeps its own data, and the parts of it the snapshot writes.
const DOT_GIT = '.git';
const INFO_DIR = 'info';
const OBJECTS_DIR = 'objects';
const INDEX_FILE = 'index';
const INIT = 'init';

const TRAILING_SLASH = /\/$/;
const GLOB_SPECIAL = /[*?[\]\\!#]/g;

export async function git(argv: string[], cwd: string): Promise<string> {
  const { code, stdout, output } = await runCommand([GIT, ...argv], cwd);
  if (code !== 0) throw new Error(`git ${argv.join(' ')}: ${output.trim()}`);
  return stdout.trim();
}

// Git sets these for its hooks; left in place they would point every tool and test the check starts at this repository.
const HOOK_GIT_VARIABLES = ['GIT_INDEX_FILE', 'GIT_DIR', 'GIT_WORK_TREE', 'GIT_PREFIX', 'GIT_COMMON_DIR', 'GIT_OBJECT_DIRECTORY'];

// Git hands a hook the index of the commit being made (a temporary one for `commit -a` or `commit <path>`); it is read once, then cleared.
export function takeHookIndex(root: string): string | null {
  const fromHook = process.env['GIT_INDEX_FILE'];
  for (const name of HOOK_GIT_VARIABLES) delete process.env[name];
  return fromHook ? resolve(root, fromHook) : null;
}

// Ignored files never get checked, but tools need them: node_modules, generated type stubs, build output of references.
export async function linkIgnored(root: string, snapshot: string): Promise<string[]> {
  const listed = await git([LS_FILES, '-z', OTHERS, '--ignored', EXCLUDE_STANDARD, DIRECTORY], root);
  const entries = listed
    .split(NUL)
    .filter(Boolean)
    .map((entry) => entry.replace(TRAILING_SLASH, ''));
  for (const entry of entries) {
    await mkdir(dirname(join(snapshot, entry)), { recursive: true });
    await symlink(join(root, entry), join(snapshot, entry));
  }
  return entries;
}

async function excludeLinks(snapshot: string, entries: string[]): Promise<void> {
  // A pattern like `.expo/` matches only folders, and a link is a file to git, so each link is excluded by its exact path.
  const exclude = entries.map((entry) => `/${entry.replace(GLOB_SPECIAL, '\\$&')}`).join('\n');
  await appendFile(join(snapshot, DOT_GIT, INFO_DIR, 'exclude'), `\n${exclude}\n`);
}

// A repository of its own, borrowing the real objects, so every git call of the steps sees exactly the commit's files.
async function buildSnapshot(root: string, snapshot: string, hookIndex: string | null): Promise<void> {
  const gitDir = resolve(root, await git([REV_PARSE, '--absolute-git-dir'], root));
  const commonDir = resolve(root, await git([REV_PARSE, '--git-common-dir'], root));
  await git([INIT, '-q'], snapshot);
  await writeFile(join(snapshot, DOT_GIT, OBJECTS_DIR, INFO_DIR, 'alternates'), `${join(commonDir, OBJECTS_DIR)}\n`);
  await copyFile(hookIndex ?? join(gitDir, INDEX_FILE), join(snapshot, DOT_GIT, INDEX_FILE));
  const { code, output } = await runCommand([GIT, 'checkout-index', '--all', '--force'], snapshot, {
    env: { GIT_INDEX_FILE: join(snapshot, DOT_GIT, INDEX_FILE) },
  });
  if (code !== 0) throw new Error(`git checkout-index: ${output.trim()}`);
  await excludeLinks(snapshot, await linkIgnored(root, snapshot));
}

// Raised only while the snapshot is built, so a failing check is never mistaken for a missing snapshot.
export class SnapshotError extends Error {}

function snapshotError(error: unknown): SnapshotError {
  return new SnapshotError(error instanceof Error ? error.message : String(error), { cause: error });
}

// The staged tree is what gets committed; unstaged edits and untracked files neither block the commit nor hide its problems.
export async function withIndexSnapshot<Result>(root: string, hookIndex: string | null, run: (snapshot: string) => Promise<Result>): Promise<Result> {
  const snapshot = await mkdtemp(join(tmpdir(), 'sheriff-index-')).catch((error: unknown) => {
    throw snapshotError(error);
  });
  try {
    await buildSnapshot(root, snapshot, hookIndex).catch((error: unknown) => {
      throw snapshotError(error);
    });
    return await run(snapshot);
  } finally {
    // A temporary folder left behind must not replace the check's own result or error.
    await rm(snapshot, { recursive: true, force: true }).catch(() => undefined);
  }
}
