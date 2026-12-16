import { existsSync } from 'node:fs';
import { readFile } from 'node:fs/promises';
import { join, matchesGlob, relative } from 'node:path';
import { workspacePatterns } from '#src/apps/app-folders';
import { parseJsonc } from '#src/source/parse-jsonc';
import { runCommand } from '#src/source/run-command';
import type { App, Finding, Step } from '#src/types';
import { lockDifferences } from './lock-manifest';
import { tail } from './tool-output';

const BUN_LOCK = 'bun.lock';
const OTHER_LOCKS = ['package-lock.json', 'yarn.lock', 'pnpm-lock.yaml', 'bun.lockb'];
const LOCKFILE_CHANGED = /lockfile had changes/;
const LOCKFILE_UNREADABLE = /failed to parse lockfile/;
const HAND_EDITED = 'package.json elle değişmiş ya da bun.lock güncel değil; paketi bun add / bun remove ile kurun.';

function otherLockFindings(dir: string): Finding[] {
  return OTHER_LOCKS.filter((name) => existsSync(join(dir, name))).map((name) => ({ file: name, text: `yalnız bun.lock kullanılır; ${name} kaldırılmalı` }));
}

// A workspace member has no lockfile of its own; the root bun.lock holds its entry.
async function workspaceOf(app: App, root: string): Promise<string | null> {
  const path = relative(root, app.dir);
  if (path === '' || !existsSync(join(root, 'package.json'))) return null;
  const patterns = workspacePatterns(parseJsonc(await readFile(join(root, 'package.json'), 'utf8'))) ?? [];
  return patterns.some((pattern) => matchesGlob(path, pattern)) ? path : null;
}

// Scripts never run during the check; the dry run only compares the manifest with the lockfile.
export async function dryRun(dir: string): Promise<Finding[]> {
  const { code, output } = await runCommand(['bun', 'install', '--frozen-lockfile', '--dry-run', '--ignore-scripts'], dir);
  // A lockfile bun cannot parse also makes it say the lockfile changed; the parse error is the real cause.
  if (LOCKFILE_UNREADABLE.test(output)) return tail(output);
  if (LOCKFILE_CHANGED.test(output)) return [{ file: 'package.json', text: HAND_EDITED }];
  return code === 0 ? [] : tail(output);
}

async function standaloneFindings(app: App): Promise<Finding[]> {
  const lockFile = join(app.dir, BUN_LOCK);
  if (!existsSync(lockFile)) return app.dependencies.length > 0 ? [{ file: BUN_LOCK, text: 'bun.lock yok; paketler bun add ile kurulmalı' }] : [];
  const installed = await dryRun(app.dir);
  return installed.length > 0 ? installed : lockDifferences(lockFile, app.dir, '');
}

export const packagesStep: Step = {
  key: 'packages',
  title: 'Paketler bun add ile kurulmuş (package.json ve bun.lock uyumlu)',
  run: async (app, root) => {
    const others = otherLockFindings(app.dir);
    const workspace = await workspaceOf(app, root);
    if (workspace === null) return [...others, ...(await standaloneFindings(app))];
    const rootLock = join(root, BUN_LOCK);
    if (!existsSync(rootLock)) return [...others, { file: BUN_LOCK, text: 'kökte bun.lock yok; workspace paketleri bun add ile kurulmalı' }];
    return [...others, ...(await lockDifferences(rootLock, app.dir, workspace))];
  },
};
