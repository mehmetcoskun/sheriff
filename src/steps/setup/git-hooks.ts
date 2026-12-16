import { existsSync, statSync } from 'node:fs';
import { readFile } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { runCommand } from '#src/source/run-command';
import type { App, Finding } from '#src/types';

const HOOKS_DIR = '.githooks';
const EXECUTE_BITS = 0o111;
const E2E_SCRIPT = 'test:e2e';
// Git does not put node_modules/.bin on a hook's PATH, so a local sheriff is reached through bun.
const SHERIFF = String.raw`(?:bun\s+run(?:\s+--?[\w-]+)*\s+check|bunx\s+sheriff)`;
const OPTIONS = String.raw`(?:\s+--?[\w-]+(?:[=\s][^\s;&|]+)?)*`;
const SETUP_LINE = /^(set\s+-[a-z]*e[a-z]*|cd\s+[^\s;&|]+)$/;
const STOPS_ON_ERROR = /^set\s+-[a-z]*e/;
const EXEC_PREFIX = /^exec\s+/;
const SHEBANG = /^#!/;
const COMMENT = /^#/;

type Hook = { name: string; command: RegExp; purpose: string };

const PRE_COMMIT: Hook = {
  name: 'pre-commit',
  command: new RegExp(`^${SHERIFF}(?:\\s+--[\\w-]+)*$`),
  purpose: 'check çalıştırmalı: exec bun run --silent check --quiet',
};
const COMMIT_MSG: Hook = {
  name: 'commit-msg',
  command: new RegExp(`^${SHERIFF}\\s+commit-msg\\s+"\\$1"$`),
  purpose: 'mesajı denetlemeli: exec bun run --silent check commit-msg "$1"',
};
const PRE_PUSH: Hook = {
  name: 'pre-push',
  command: new RegExp(`^bun\\s+run${OPTIONS}\\s+${E2E_SCRIPT}$`),
  purpose: 'uçtan uca testleri çalıştırmalı: bun run --cwd <uygulama> test:e2e',
};

function effectiveLines(body: string): string[] {
  const lines = body.split('\n').map((line) => line.trim());
  return lines.filter((line) => line !== '' && !SHEBANG.test(line) && !COMMENT.test(line));
}

// Only the command itself and harmless setup may run, so nothing can swallow its exit code or end the hook first.
function bodyFindings(file: string, hook: Hook, body: string): Finding[] {
  const lines = effectiveLines(body);
  const commands = lines.filter((line) => hook.command.test(line.replace(EXEC_PREFIX, '')));
  const others = lines.filter((line) => !commands.includes(line) && !SETUP_LINE.test(line));
  const findings = others.map((line) => ({ file, text: `kancada izin verilmeyen satır: ${line} (kanca yalnız ${hook.purpose})` }));
  if (commands.length === 0) findings.push({ file, text: `kanca ${hook.purpose}` });
  if (commands.length > 1 && !lines.some((line) => STOPS_ON_ERROR.test(line)))
    findings.push({ file, text: 'birden çok komutlu kanca set -e ile başlamalı, yoksa ilk komutun hatası yutulur' });
  return findings;
}

async function hookFindings(root: string, hook: Hook): Promise<Finding[]> {
  const path = join(root, HOOKS_DIR, hook.name);
  const file = `${HOOKS_DIR}/${hook.name}`;
  if (!existsSync(path)) return [{ file, text: `kanca yok; ${hook.purpose}` }];
  const findings = (statSync(path).mode & EXECUTE_BITS) === 0 ? [{ file, text: 'kanca çalıştırılabilir değil (chmod +x)' }] : [];
  return [...findings, ...bodyFindings(file, hook, await readFile(path, 'utf8'))];
}

async function hooksPathFindings(root: string): Promise<Finding[]> {
  const { stdout } = await runCommand(['git', 'config', '--get', 'core.hooksPath'], root);
  const value = stdout.trim();
  if (value !== '' && resolve(root, value) === resolve(root, HOOKS_DIR)) return [];
  return [{ file: '.git/config', text: `core.hooksPath ${HOOKS_DIR} olmalı (git config core.hooksPath ${HOOKS_DIR})` }];
}

// Rules only hold if they run before every commit; commit messages only through commit-msg, end-to-end tests before push.
export async function gitHookFindings(root: string, apps: App[]): Promise<Finding[]> {
  const hasE2e = apps.some((app) => app.scripts[E2E_SCRIPT] !== undefined);
  const hooks = hasE2e ? [PRE_COMMIT, COMMIT_MSG, PRE_PUSH] : [PRE_COMMIT, COMMIT_MSG];
  const perHook = await Promise.all(hooks.map((hook) => hookFindings(root, hook)));
  return [...(await hooksPathFindings(root)), ...perHook.flat()];
}
