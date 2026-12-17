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

function addCommand(plan: SyncPlan): string[] {
  return [BUN, 'add', '-d', '-E', ...plan.packages];
}

function scriptCommand([name, command]: [string, string]): string[] {
  return [BUN, 'pm', 'pkg', 'set', `scripts.${name}=${command}`];
}

async function describe(plan: SyncPlan): Promise<string> {
  const lines = [plan.app.name];
  if (plan.blocked.length > 0) {
    lines.push('  ✗ yazılmadı; önce bunlar çözülmeli (sync bir ayarı sessizce silmez):');
    lines.push(...plan.blocked.map((text) => `    - ${text}`));
  }
  for (const change of plan.files) lines.push(`  ${change.file}${change.current === null ? ' (yeni)' : ''}`, await diffText(change));
  lines.push(...plan.removals.map((file) => `  ${file} silinir (yerine .prettierrc.json)`));
  if (plan.packages.length > 0) lines.push(`  $ ${addCommand(plan).map(shellWord).join(' ')}`);
  lines.push(...plan.scripts.map((script) => `  $ ${scriptCommand(script).map(shellWord).join(' ')}`));
  if (isUpToDate(plan)) lines.push('  ✓ güncel');
  return lines.join('\n');
}

// Files first, then the manifest through bun itself, so package.json and bun.lock never disagree.
async function apply(plan: SyncPlan): Promise<string[]> {
  const dir = plan.app.dir;
  await Promise.all(plan.files.map((change) => writeFile(join(dir, change.file), change.next)));
  await Promise.all(plan.removals.map((file) => rm(join(dir, file))));
  const commands = [...plan.scripts.map(scriptCommand), ...(plan.packages.length > 0 ? [addCommand(plan)] : [])];
  const failures: string[] = [];
  for (const command of commands) {
    const { code, output } = await runCommand(command, dir);
    if (code !== 0) failures.push(`${command.join(' ')}: ${output.trim().split('\n').at(-1) ?? ''}`);
  }
  return failures;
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
