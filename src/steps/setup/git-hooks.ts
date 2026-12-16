import { existsSync, statSync } from 'node:fs';
import { join, relative, resolve } from 'node:path';
import { GIT } from '#src/source/known-names';
import { readText } from '#src/source/read-text';
import { runCommand } from '#src/source/run-command';
import type { App, Finding } from '#src/types';

const GIT_CONFIG = 'config';

const HOOKS_DIR = '.githooks';
const EXECUTE_BITS = 0o111;
const E2E_SCRIPT = 'test:e2e';
// Git does not put node_modules/.bin on a hook's PATH, so a local sheriff is reached through bun.
const SHERIFF = String.raw`(?:bun\s+run(?:\s+--?[\w-]+)*\s+check|bunx\s+sheriff)`;
const OPTIONS = String.raw`(?:\s+--?[\w-]+(?:[=\s][^\s;&|]+)?)*`;
// Only options that keep commands running and stop on errors: -n would skip every command and still exit 0.
const SET_ERREXIT = String.raw`set\s+-(?=[euxv]*e)[euxv]+(?:\s+-o\s+pipefail)?`;
// Before the command a hook may only move to the repository root: any other folder runs that folder's own check script instead.
const ROOT_CD = /^cd\s+"\$\(git\s+rev-parse\s+--show-toplevel\)"$/;
const CD_LINE = /^cd\b/;
const EXIT_LINE = /^exit\b/;
// -n reads every command without running it and +e turns stopping on errors off: the hook would pass without the check.
const UNSAFE_SET = /^set\s+(?:-\w*n|\+\w*e)/;
const CWD_OPTION = /--cwd(?:=|\s+)(\S+)/;
const QUOTES = /^["']|["']$/g;
const DIR_EDGES = /^\.\/|\/$/g;
const STOPS_ON_ERROR = new RegExp(`^${SET_ERREXIT}$`);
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

// Without set -e a hook exits with its last line's code, so the command must come last; exec ends the hook, so nothing may follow it.
function exitCodeFindings(file: string, lines: string[], commands: string[]): Finding[] {
  const isStoppingOnError = STOPS_ON_ERROR.test(lines[0] ?? '');
  const findings: Finding[] = [];
  if (commands.length > 1 && !isStoppingOnError)
    findings.push({ file, text: 'birden çok komutlu kancanın ilk satırı set -e olmalı, yoksa ilk komutun hatası yutulur' });
  if (commands.length === 1 && !isStoppingOnError && lines.at(-1) !== commands[0])
    findings.push({
      file,
      text: 'komuttan sonra satır var; kanca son satırın çıkış koduyla biter, komutun hatası yutulur (komut son satır olmalı ya da set -e ile başlanmalı)',
    });
  const earlyExec = lines.slice(0, -1).filter((line) => EXEC_PREFIX.test(line));
  findings.push(...earlyExec.map((line) => ({ file, text: `exec kancayı bitirir, ardındaki satırlar hiç çalışmaz: ${line}` })));
  return findings;
}

// R11.2: other commands are free; only what keeps the command from running or swallows its exit code is red.
function bodyFindings(file: string, hook: Hook, lines: string[]): Finding[] {
  const isCommand = (line: string): boolean => hook.command.test(line.replace(EXEC_PREFIX, ''));
  const commands = lines.filter(isCommand);
  if (commands.length === 0) return [{ file, text: `kanca ${hook.purpose}` }];
  const before = lines.slice(0, lines.findLastIndex(isCommand));
  const exits = before.filter((line) => EXIT_LINE.test(line)).map((line) => `exit komuttan önce kancayı bitirir, komut hiç çalışmaz: ${line}`);
  const moves = before
    .filter((line) => CD_LINE.test(line) && !ROOT_CD.test(line))
    .map((line) => `komuttan önce başka klasöre geçiliyor, orada o klasörün check'i çalışır: ${line} (yalnız cd "$(git rev-parse --show-toplevel)")`);
  const sets = lines.filter((line) => UNSAFE_SET.test(line)).map((line) => `${line} komutları çalıştırmaz ya da hatasını yutar`);
  return [...[...exits, ...moves, ...sets].map((text) => ({ file, text })), ...exitCodeFindings(file, lines, commands)];
}

function cwdOf(line: string): string {
  const value = line.match(CWD_OPTION)?.[1] ?? '';
  return value.replace(QUOTES, '').replace(DIR_EDGES, '');
}

// Every app with end-to-end tests must run them before a push, not just the first one written into the hook.
function e2eCoverageFindings(file: string, lines: string[], e2eDirs: string[]): Finding[] {
  const covered = new Set(lines.filter((line) => PRE_PUSH.command.test(line.replace(EXEC_PREFIX, ''))).map(cwdOf));
  return e2eDirs
    .filter((dir) => !covered.has(dir))
    .map((dir) => ({
      file,
      text: `pre-push ${dir === '' ? 'kökteki' : dir} uygulamasının uçtan uca testlerini çalıştırmıyor: bun run${dir === '' ? '' : ` --cwd ${dir}`} test:e2e`,
    }));
}

async function hookFindings(root: string, hook: Hook, e2eDirs: string[]): Promise<Finding[]> {
  const path = join(root, HOOKS_DIR, hook.name);
  const file = `${HOOKS_DIR}/${hook.name}`;
  if (!existsSync(path)) return [{ file, text: `kanca yok; ${hook.purpose}` }];
  const findings = (statSync(path).mode & EXECUTE_BITS) === 0 ? [{ file, text: 'kanca çalıştırılabilir değil (chmod +x)' }] : [];
  const lines = effectiveLines(await readText(path));
  const coverage = hook === PRE_PUSH ? e2eCoverageFindings(file, lines, e2eDirs) : [];
  return [...findings, ...bodyFindings(file, hook, lines), ...coverage];
}

async function hooksPathFindings(root: string): Promise<Finding[]> {
  const { stdout } = await runCommand([GIT, GIT_CONFIG, '--get', 'core.hooksPath'], root);
  const value = stdout.trim();
  if (value !== '' && resolve(root, value) === resolve(root, HOOKS_DIR)) return [];
  return [{ file: '.git/config', text: `core.hooksPath ${HOOKS_DIR} olmalı (git config core.hooksPath ${HOOKS_DIR})` }];
}

// Rules only hold if they run before every commit; commit messages only through commit-msg, end-to-end tests before push.
export async function gitHookFindings(root: string, apps: App[], gitRoot: string): Promise<Finding[]> {
  const e2eDirs = apps.filter((app) => app.scripts[E2E_SCRIPT] !== undefined).map((app) => relative(root, app.dir));
  const hooks = e2eDirs.length > 0 ? [PRE_COMMIT, COMMIT_MSG, PRE_PUSH] : [PRE_COMMIT, COMMIT_MSG];
  const perHook = await Promise.all(hooks.map((hook) => hookFindings(root, hook, e2eDirs)));
  return [...(await hooksPathFindings(gitRoot)), ...perHook.flat()];
}
