import { rm, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { discoverApps } from '#src/apps/discover-apps';
import { BUN } from '#src/source/known-names';
import { runCommand } from '#src/source/run-command';
import { bunCommands, describePlan } from './sync-describe';
import { isUpToDate, syncPlan, type SyncPlan } from './sync-plan';

export type SyncOptions = { isWrite: boolean; only: string | null };

const DIFF_EXIT_CODE = 1;

// The bun running sheriff, so sync works where bun is not on PATH; the command shown names it plainly.
const bunPath = (): string => (process.versions.bun ? process.execPath : BUN);

// The manifest through bun itself first, so package.json and bun.lock never disagree; the settings files only once every bun command went through, so a failed install leaves the app as it was.
async function apply(plan: SyncPlan): Promise<string[]> {
  const dir = plan.app.dir;
  for (const command of bunCommands(plan)) {
    const { code, output } = await runCommand([bunPath(), ...command.slice(1)], dir);
    if (code !== 0) return [`${command.join(' ')}: ${output.trim().split('\n').at(-1) ?? ''}`];
  }
  await Promise.all(plan.files.map((change) => writeFile(join(dir, change.file), change.next)));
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
    const plan = await syncPlan(app);
    print(await describePlan(plan));
    if (plan.blocked.length > 0) isClean = false;
    else if (options.isWrite && !isUpToDate(plan)) {
      const failures = await apply(plan);
      print(failures.length === 0 ? '  ✓ yazıldı' : failures.map((failure) => `  ✗ ${failure}`).join('\n'));
      if (failures.length > 0) isClean = false;
    } else if (!isUpToDate(plan)) isClean = false;
  }
  return isClean ? 0 : DIFF_EXIT_CODE;
}
