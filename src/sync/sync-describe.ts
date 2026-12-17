import { rm, writeFile } from 'node:fs/promises';
import { devNull } from 'node:os';
import { join } from 'node:path';
import { ASTRO_SORTER_FILE } from '#src/profile/prettier-profile';
import { BUN, GIT } from '#src/source/known-names';
import { runCommand } from '#src/source/run-command';
import { scratchDir } from '#src/source/scratch-dir';
import { isUpToDate, type FileChange, type SyncPlan } from './sync-plan';

const HUNK_START = /^@@ /;
const INDENT = '    ';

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

function removeCommand(plan: SyncPlan): string[] {
  return [BUN, 'remove', ...plan.moved];
}

function addCommand(plan: SyncPlan): string[] {
  return [BUN, 'add', '-d', '-E', ...plan.packages];
}

function scriptCommand([name, command]: [string, string]): string[] {
  return [BUN, 'pm', 'pkg', 'set', `scripts.${name}=${command}`];
}

// The dev copy of a peer-only package, and the peer range of a moved one, go into the manifest by hand; then one install brings the lock in line.
function manifestCommands(plan: SyncPlan): string[][] {
  const sets = [
    ...plan.peerCopies.map(([name, range]) => [BUN, 'pm', 'pkg', 'set', `devDependencies.${name}=${range}`]),
    ...plan.peerRestores.map(([name, range]) => [BUN, 'pm', 'pkg', 'set', `peerDependencies.${name}=${range}`]),
  ];
  return sets.length === 0 ? [] : [...sets, [BUN, 'install']];
}

export function bunCommands(plan: SyncPlan): string[][] {
  return [
    ...(plan.moved.length > 0 ? [removeCommand(plan)] : []),
    ...(plan.packages.length > 0 ? [addCommand(plan)] : []),
    ...manifestCommands(plan),
    ...plan.scripts.map(scriptCommand),
  ];
}

// What sync would change in one app, shown before anything is written: file diffs, removals, scripts and the bun commands.
export async function describePlan(plan: SyncPlan): Promise<string> {
  const lines = [plan.app.name];
  if (plan.blocked.length > 0) {
    lines.push('  ✗ yazılmadı; önce bunlar çözülmeli (sync bir ayarı sessizce silmez):');
    lines.push(...plan.blocked.map((text) => `    - ${text}`));
  }
  for (const change of plan.files) lines.push(`  ${change.file}${change.current === null ? ' (yeni)' : ''}`, await diffText(change));
  lines.push(
    ...plan.removals.map((file) => `  ${file} silinir (${file === ASTRO_SORTER_FILE ? 'Tailwind yok, sıralayıcı gerekmiyor' : 'yerine .prettierrc.json'})`),
  );
  lines.push(...plan.scripts.map(([name]) => `  betik ${name}: ${JSON.stringify(plan.app.scripts[name] ?? 'yok')} yerine`));
  lines.push(...plan.downgrades.map((text) => `  ${text}`));
  lines.push(...bunCommands(plan).map((command) => `  $ ${command.map(shellWord).join(' ')}`));
  if (isUpToDate(plan)) lines.push('  ✓ güncel');
  return lines.join('\n');
}
