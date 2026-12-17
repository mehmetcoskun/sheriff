import { rm, writeFile } from 'node:fs/promises';
import { devNull } from 'node:os';
import { join } from 'node:path';
import { discoverApps } from '#src/apps/discover-apps';
import { BUN, GIT } from '#src/source/known-names';
import { runCommand } from '#src/source/run-command';
import { scratchDir } from '#src/source/scratch-dir';
import { isUpToDate, syncPlan, type FileChange, type SyncPlan } from './sync-plan';

export type SyncOptions = { isWrite: boolean; only: string | null };

const HUNK_START = /^@@ /;
const INDENT = '    ';
const DIFF_EXIT_CODE = 1;

// git's own diff of the two texts, from the first hunk on; the file header is printed by sync itself.
async function diffText(change: FileChange): Promise<string> {
  const dir = await scratchDir('sheriff-sync-');
  try {
    const before = change.current === null ? devNull : join(dir, 'before');
    if (change.current !== null) await writeFile(before, change.current);
    await writeFile(join(dir, 'after'), change.next);
    const { stdout } = await runCommand([GIT, 'diff', '--no-index', '--no-color', '--', before, join(dir, 'after')], dir);
    const lines = stdout.split('\n');
    const start = lines.findIndex((line) => HUNK_START.test(line));
    return lines
      .slice(start === -1 ? lines.length : start)
      .filter(Boolean)
      .map((line) => `${INDENT}${line}`)
      .join('\n');
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
}

const shellWord = (word: string): string => (/^[\w@./:=-]+$/.test(word) ? word : `'${word.replaceAll("'", String.raw`'\''`)}'`);

// The bun running sheriff, so sync works where bun is not on PATH; the command shown names it plainly.
const bunPath = (): string => (process.versions.bun ? process.execPath : BUN);

function removeCommand(plan: SyncPlan): string[] {
  return [BUN, 'remove', ...plan.moved];
}

function addCommand(plan: SyncPlan): string[] {
  return [BUN, 'add', '-d', '-E', ...plan.packages];
}

function scriptCommand([name, command]: [string, string]): string[] {
  return [BUN, 'pm', 'pkg', 'set', `scripts.${name}=${command}`];
}

function bunCommands(plan: SyncPlan): string[][] {
  return [...(plan.moved.length > 0 ? [removeCommand(plan)] : []), ...(plan.packages.length > 0 ? [addCommand(plan)] : []), ...plan.scripts.map(scriptCommand)];
}

async function describe(plan: SyncPlan): Promise<string> {
  const lines = [plan.app.name];
  if (plan.blocked.length > 0) {
    lines.push('  ✗ yazılmadı; önce bunlar çözülmeli (sync bir ayarı sessizce silmez):');
    lines.push(...plan.blocked.map((text) => `    - ${text}`));
  }
  for (const change of plan.files) lines.push(`  ${change.file}${change.current === null ? ' (yeni)' : ''}`, await diffText(change));
  lines.push(...plan.removals.map((file) => `  ${file} silinir (yerine .prettierrc.json)`));
  lines.push(...plan.scripts.map(([name]) => `  betik ${name}: ${JSON.stringify(plan.app.scripts[name] ?? 'yok')} yerine`));
  lines.push(...bunCommands(plan).map((command) => `  $ ${command.map(shellWord).join(' ')}`));
  if (isUpToDate(plan)) lines.push('  ✓ güncel');
  return lines.join('\n');
}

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
    print(await describe(plan));
    if (plan.blocked.length > 0) isClean = false;
    else if (options.isWrite && !isUpToDate(plan)) {
      const failures = await apply(plan);
      print(failures.length === 0 ? '  ✓ yazıldı' : failures.map((failure) => `  ✗ ${failure}`).join('\n'));
      if (failures.length > 0) isClean = false;
    } else if (!isUpToDate(plan)) isClean = false;
  }
  return isClean ? 0 : DIFF_EXIT_CODE;
}
