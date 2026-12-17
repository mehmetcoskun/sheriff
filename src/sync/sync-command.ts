import { existsSync } from 'node:fs';
import { readFile, rename, rm, writeFile } from 'node:fs/promises';
import { dirname, join, relative } from 'node:path';
import { discoverApps } from '#src/apps/discover-apps';
import { BUN, BUN_LOCK, MANIFEST_FILE } from '#src/source/known-names';
import { runCommand } from '#src/source/run-command';
import { bunCommands, describePlan } from './sync-describe';
import { isUpToDate, syncPlan, type SyncPlan } from './sync-plan';

export type SyncOptions = { isWrite: boolean; only: string | null };

const DIFF_EXIT_CODE = 1;

// The bun running sheriff, so sync works where bun is not on PATH; the command shown names it plainly.
const bunPath = (): string => (process.versions.bun ? process.execPath : BUN);

type Snapshot = { path: string; text: string | null }[];

// The files bun rewrites: the app's manifest, its own lock, and the lock of every folder up to the root, where a workspace keeps one.
function bunFiles(dir: string, root: string): string[] {
  const locks: string[] = [];
  for (let folder = dir; ; folder = dirname(folder)) {
    locks.push(join(folder, BUN_LOCK));
    if (relative(root, folder) === '' || folder === dirname(folder)) break;
  }
  return [join(dir, MANIFEST_FILE), ...locks];
}

async function snapshot(paths: string[]): Promise<Snapshot> {
  return Promise.all(paths.map(async (path) => ({ path, text: existsSync(path) ? await readFile(path, 'utf8') : null })));
}

async function restore(saved: Snapshot): Promise<void> {
  await Promise.all(saved.map(({ path, text }) => (text === null ? rm(path, { force: true }) : writeFile(path, text))));
}

// Written beside the file and renamed over it, so a reader never sees half a file and the path itself is replaced.
async function replaceFile(path: string, text: string): Promise<void> {
  const temporary = `${path}.sheriff-${process.pid}`;
  await writeFile(temporary, text);
  await rename(temporary, path);
}

// The manifest through bun itself first, so package.json and bun.lock never disagree; a failed command puts both back as they were, and the settings files are written only once every command went through.
async function apply(plan: SyncPlan, root: string): Promise<string[]> {
  const dir = plan.app.dir;
  const saved = await snapshot(bunFiles(dir, root));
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
