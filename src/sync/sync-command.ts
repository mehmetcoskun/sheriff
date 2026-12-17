import { existsSync, realpathSync } from 'node:fs';
import { chmod, readFile, rename, rm, stat, writeFile } from 'node:fs/promises';
import { dirname, join, sep } from 'node:path';
import { discoverApps } from '#src/apps/discover-apps';
import { REV_PARSE, SHOW_TOPLEVEL } from '#src/source/git-args';
import { BUN, BUN_LOCK, GIT, MANIFEST_FILE } from '#src/source/known-names';
import { readJsonObject } from '#src/source/read-json';
import { runCommand } from '#src/source/run-command';
import { bunCommands, describePlan } from './sync-describe';
import { isUpToDate, syncPlan, type SyncPlan } from './sync-plan';

export type SyncOptions = { isWrite: boolean; only: string | null };

const DIFF_EXIT_CODE = 1;
const PERMISSION_BITS = 0o777;

// The bun running sheriff, so sync works where bun is not on PATH; the command shown names it plainly.
const bunPath = (): string => (process.versions.bun ? process.execPath : BUN);

type Snapshot = { path: string; text: string | null }[];

// The top of the repository the app is in, or the folder sync was started from when that is higher (an app that is its own repository, a folder outside any).
async function repositoryTop(dir: string, root: string): Promise<string> {
  const { code, stdout } = await runCommand([GIT, REV_PARSE, SHOW_TOPLEVEL], dir);
  const start = realpathSync(root);
  if (code !== 0) return start;
  const top = realpathSync(stdout.trim());
  return top.startsWith(`${start}${sep}`) ? start : top;
}

// The nearest folder above the app whose manifest declares workspaces: bun writes the lock there whatever git says (a submodule app run from its own folder).
async function workspaceTop(dir: string): Promise<string | null> {
  for (let folder = dirname(dir); folder !== dirname(folder); folder = dirname(folder)) {
    const manifest = await readJsonObject(join(folder, MANIFEST_FILE));
    if (manifest?.['workspaces'] !== undefined) return realpathSync(folder);
  }
  return null;
}

// The files bun rewrites: the app's manifest, its own lock, and the lock of every folder up to the repository's top or the workspace root, whichever is higher.
async function bunFiles(dir: string, root: string): Promise<string[]> {
  const repository = await repositoryTop(dir, root);
  const workspace = await workspaceTop(dir);
  const top = workspace !== null && repository.startsWith(`${workspace}${sep}`) ? workspace : repository;
  const locks: string[] = [];
  for (let folder = dir; ; folder = dirname(folder)) {
    locks.push(join(folder, BUN_LOCK));
    if (realpathSync(folder) === top || folder === dirname(folder)) break;
  }
  return [join(dir, MANIFEST_FILE), ...locks];
}

async function snapshot(paths: string[]): Promise<Snapshot> {
  return Promise.all(paths.map(async (path) => ({ path, text: existsSync(path) ? await readFile(path, 'utf8') : null })));
}

async function restore(saved: Snapshot): Promise<void> {
  await Promise.all(saved.map(({ path, text }) => (text === null ? rm(path, { force: true }) : writeFile(path, text))));
}

// Written beside the file with its permissions and renamed over it, so a reader never sees half a file; a failed rename leaves no temporary file behind.
async function replaceFile(path: string, text: string): Promise<void> {
  const temporary = `${path}.sheriff-${process.pid}`;
  const mode = existsSync(path) ? (await stat(path)).mode & PERMISSION_BITS : undefined;
  try {
    await writeFile(temporary, text, mode === undefined ? undefined : { mode });
    if (mode !== undefined) await chmod(temporary, mode);
    await rename(temporary, path);
  } finally {
    await rm(temporary, { force: true });
  }
}

// The manifest through bun itself first, so package.json and bun.lock never disagree; a failed command puts both back as they were, and the settings files are written only once every command went through.
async function apply(plan: SyncPlan, root: string): Promise<string[]> {
  const dir = plan.app.dir;
  const saved = await snapshot(await bunFiles(dir, root));
  for (const command of bunCommands(plan)) {
    const { code, output } = await runCommand([bunPath(), ...command.slice(1)], dir);
    if (code === 0) continue;
    await restore(saved);
    // node_modules follows the restored lock when the packages are at hand; when they are not, the lock still says what to install.
    await runCommand([bunPath(), 'install'], dir);
    return [`${command.join(' ')}: ${output.trim().split('\n').at(-1) ?? ''}`, `${MANIFEST_FILE} ve ${BUN_LOCK} geri yazıldı; ayar dosyalarına dokunulmadı`];
  }
  await Promise.all(plan.files.map((change) => replaceFile(join(dir, change.file), change.next)));
  await Promise.all(plan.removals.map((file) => rm(join(dir, file))));
  return [];
}

// `sheriff sync` shows what each app needs to run its own lint and format as sheriff does; `--write` makes it so.
export async function runSync(root: string, options: SyncOptions, print: (text: string) => void): Promise<number> {
  const discovery = await discoverApps(root);
  if (discovery.problems.length > 0) {
    print(discovery.problems.map((problem) => `✗ ${problem.file}: ${problem.text}`).join('\n'));
    return DIFF_EXIT_CODE;
  }
  const apps = discovery.apps.filter((app) => options.only === null || app.name === options.only);
  let isClean = true;
  for (const app of apps) {
    const plan = await syncPlan(app, root);
    print(await describePlan(plan));
    if (plan.blocked.length > 0) isClean = false;
    else if (options.isWrite && !isUpToDate(plan)) {
      const failures = await apply(plan, root);
      print(failures.length === 0 ? '  ✓ yazıldı' : failures.map((failure) => `  ✗ ${failure}`).join('\n'));
      if (failures.length > 0) isClean = false;
    } else if (!isUpToDate(plan)) isClean = false;
  }
  return isClean ? 0 : DIFF_EXIT_CODE;
}
