import { existsSync, statSync } from 'node:fs';
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { runCommand } from '#src/source/run-command';
import type { App, Finding } from '#src/types';

const HOOKS_DIR = '.githooks';
const EXECUTE_BITS = 0o111;
const E2E_SCRIPT = 'test:e2e';

type Hook = { name: string; call: RegExp; purpose: string };

const PRE_COMMIT: Hook = { name: 'pre-commit', call: /\bbun run(\s+-{1,2}[\w-]+)*\s+check\b|\bsheriff\b/, purpose: 'check betiğini çağırmalı' };
const COMMIT_MSG: Hook = { name: 'commit-msg', call: /(sheriff|cli\.ts)\s+commit-msg\s+"\$1"/, purpose: 'sheriff commit-msg "$1" çağırmalı' };
const PRE_PUSH: Hook = { name: 'pre-push', call: /test:e2e/, purpose: 'uçtan uca testleri (test:e2e) çağırmalı' };

async function hookFindings(root: string, hook: Hook): Promise<Finding[]> {
  const path = join(root, HOOKS_DIR, hook.name);
  const file = `${HOOKS_DIR}/${hook.name}`;
  if (!existsSync(path)) return [{ file, text: `kanca yok; ${hook.purpose}` }];
  const findings: Finding[] = [];
  if ((statSync(path).mode & EXECUTE_BITS) === 0) findings.push({ file, text: 'kanca çalıştırılabilir değil (chmod +x)' });
  if (!hook.call.test(await readFile(path, 'utf8'))) findings.push({ file, text: `kanca ${hook.purpose}` });
  return findings;
}

async function hooksPathFindings(root: string): Promise<Finding[]> {
  const { stdout } = await runCommand(['git', 'config', '--get', 'core.hooksPath'], root);
  if (stdout.trim() === HOOKS_DIR) return [];
  return [{ file: '.git/config', text: `core.hooksPath ${HOOKS_DIR} olmalı (git config core.hooksPath ${HOOKS_DIR})` }];
}

// Rules only hold if they run before every commit; commit messages only through commit-msg, end-to-end tests before push.
export async function gitHookFindings(root: string, apps: App[]): Promise<Finding[]> {
  const hasE2e = apps.some((app) => app.scripts[E2E_SCRIPT] !== undefined);
  const hooks = hasE2e ? [PRE_COMMIT, COMMIT_MSG, PRE_PUSH] : [PRE_COMMIT, COMMIT_MSG];
  const perHook = await Promise.all(hooks.map((hook) => hookFindings(root, hook)));
  return [...(await hooksPathFindings(root)), ...perHook.flat()];
}
