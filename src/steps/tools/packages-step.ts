import { existsSync } from 'node:fs';
import { join, matchesGlob, relative } from 'node:path';
import { workspacePatterns } from '#src/apps/app-folders';
import { BUN, MANIFEST_FILE } from '#src/source/known-names';
import { parseJsonc } from '#src/source/parse-jsonc';
import { readText } from '#src/source/read-text';
import { runCommand } from '#src/source/run-command';
import type { App, Finding, Step } from '#src/types';
import { lockDifferences } from './lock-manifest';
import { tail } from './tool-output';

const BUN_LOCK = 'bun.lock';
const OTHER_LOCKS = ['package-lock.json', 'yarn.lock', 'pnpm-lock.yaml', 'bun.lockb'];
const LOCKFILE_CHANGED = /lockfile had changes/;
const LOCKFILE_UNREADABLE = /failed to parse lockfile/;
// A lockfile that covers the manifest installs without the registry; reaching for it means something is missing.
const NEEDS_REGISTRY = /failed to resolve|ConnectionRefused|error downloading/i;
// Nothing listens on the discard port, so the check never goes to the network.
const UNREACHABLE_REGISTRY = 'http://127.0.0.1:9/';
const UNVERIFIED = 'bun.lock doğrulanamadı: bun, kilitte olmayan bir paket için kayıt deposuna gitmek istedi (bun install ile kilidi tamamlayın):';
const LOCK_MISMATCH = 'bun.lock package.json ile uyuşmuyor; paketleri bun add / bun remove ile değiştirip bun install çalıştırın.';

function otherLockFindings(dir: string): Finding[] {
  return OTHER_LOCKS.filter((name) => existsSync(join(dir, name))).map((name) => ({ file: name, text: `yalnız bun.lock kullanılır; ${name} kaldırılmalı` }));
}

// A workspace member has no lockfile of its own; the root bun.lock holds its entry.
async function workspaceOf(app: App, root: string): Promise<string | null> {
  const path = relative(root, app.dir);
  if (path === '' || !existsSync(join(root, MANIFEST_FILE))) return null;
  const patterns = workspacePatterns(parseJsonc(await readText(join(root, MANIFEST_FILE)))) ?? [];
  return patterns.some((pattern) => matchesGlob(path, pattern)) ? path : null;
}

// The line that names what bun went looking for.
function registryLine(output: string): string {
  return (
    output
      .split('\n')
      .find((line) => NEEDS_REGISTRY.test(line))
      ?.trim() ?? ''
  );
}

// What the dry run's output proves: a lockfile bun cannot read, one that differs from the manifest, or only that the check could not finish.
export function dryRunFindings(code: number, output: string): Finding[] {
  // A lockfile bun cannot parse also makes it say the lockfile changed; the parse error is the real cause.
  if (LOCKFILE_UNREADABLE.test(output)) return tail(output);
  if (LOCKFILE_CHANGED.test(output)) return [{ file: MANIFEST_FILE, text: LOCK_MISMATCH }];
  // Reaching for the registry proves nothing was found offline, not that the manifest changed; the check says it could not finish.
  if (NEEDS_REGISTRY.test(output)) return [{ file: BUN_LOCK, text: `${UNVERIFIED} ${registryLine(output)}` }];
  return code === 0 ? [] : tail(output);
}

// Scripts never run during the check; the dry run only compares the manifest with the lockfile.
async function dryRun(dir: string): Promise<Finding[]> {
  const argv = [BUN, 'install', '--frozen-lockfile', '--dry-run', '--ignore-scripts', `--registry=${UNREACHABLE_REGISTRY}`];
  const { code, output } = await runCommand(argv, dir);
  return dryRunFindings(code, output);
}

// The offline comparison names the edited dependency; the dry run then catches what it cannot see, like a broken lockfile.
export async function lockFindings(dir: string, isLockRequired: boolean): Promise<Finding[]> {
  const others = otherLockFindings(dir);
  const lockFile = join(dir, BUN_LOCK);
  if (!existsSync(lockFile)) return isLockRequired ? [...others, { file: BUN_LOCK, text: 'bun.lock yok; paketler bun add ile kurulmalı' }] : others;
  const differences = await lockDifferences(lockFile, dir, '').catch(() => []);
  return [...others, ...(differences.length > 0 ? differences : await dryRun(dir))];
}

export const packagesStep: Step = {
  key: 'packages',
  title: 'Paketler bun add ile kurulmuş (package.json ve bun.lock uyumlu)',
  run: async (app, root) => {
    const workspace = await workspaceOf(app, root);
    if (workspace === null) return lockFindings(app.dir, app.dependencies.length > 0);
    const rootLock = join(root, BUN_LOCK);
    const others = otherLockFindings(app.dir);
    if (!existsSync(rootLock)) return [...others, { file: BUN_LOCK, text: 'kökte bun.lock yok; workspace paketleri bun add ile kurulmalı' }];
    return [...others, ...(await lockDifferences(rootLock, app.dir, workspace))];
  },
};
