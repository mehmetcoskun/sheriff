import { existsSync, statSync } from 'node:fs';
import { join, relative, resolve } from 'node:path';
import { GIT } from '#src/source/known-names';
import { readText } from '#src/source/read-text';
import { runCommand } from '#src/source/run-command';
import { parseShell, ShellSyntaxError } from '#src/source/shell-script';
import type { App, Finding } from '#src/types';
import { commandWords, EXEC, isSuccessExit, placesOf, shellBefore, swallowText, type Place } from './hook-flow';

const GIT_CONFIG = 'config';

const HOOKS_DIR = '.githooks';
const EXECUTE_BITS = 0o111;
const E2E_SCRIPT = 'test:e2e';
const CD = 'cd';
// Git does not put node_modules/.bin on a hook's PATH, so a local sheriff is reached through bun.
const SHERIFF = String.raw`(?:bun\s+run(?:\s+--?[\w-]+)*\s+check|bunx\s+sheriff)`;
const OPTIONS = String.raw`(?:\s+--?[\w-]+(?:[=\s][^\s;&|]+)?)*`;
// Before the command a hook may only move to the repository root: any other folder runs that folder's own check script instead.
const ROOT_CD = /^cd\s+"\$\(git\s+rev-parse\s+--show-toplevel\)"$/;
// -n reads every command without running it and +e turns stopping on errors off: the hook would pass without the check.
const UNSAFE_SET = /^set\s+(?:-\w*n|\+\w*e)/;
const CWD_OPTION = /--cwd(?:=|\s+)(\S+)/;
const QUOTES = /^["']|["']$/g;
const DIR_EDGES = /^\.\/|\/$/g;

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

function lineOf(place: Place): string {
  return place.simple.text;
}

// R12.2: the hook is read as shell; the command must run on every path, and its failure must stop the hook.
function flowFindings(file: string, hook: Hook, body: string, places: Place[]): Finding[] {
  const isCommand = (place: Place): boolean => hook.command.test(commandWords(place.simple).join(' '));
  const commands = places.filter(isCommand);
  if (commands.length === 0) return [{ file, text: `kanca ${hook.purpose}` }];
  const steady = commands.filter((place) => !place.isConditional);
  if (steady.length === 0)
    return commands.map((place) => ({ file, text: `komut yalnız koşullu yolda çalışıyor (if, case, döngü, fonksiyon ya da || ardında): ${place.andOr.text}` }));
  const lastStart = Math.max(...steady.map((place) => place.simple.start));
  const before = places.filter((place) => place.simple.start < lastStart);
  const exits = before.filter(isSuccessExit).map((place) => `exit komuttan önce kancayı bitirir, komut hiç çalışmaz: ${place.andOr.text}`);
  const moves = before
    .filter((place) => !place.isConditional && place.simple.words[0] === CD && !ROOT_CD.test(lineOf(place)))
    .map((place) => `komuttan önce başka klasöre geçiliyor, orada o klasörün check'i çalışır: ${lineOf(place)} (yalnız cd "$(git rev-parse --show-toplevel)")`);
  const execs = places
    .filter((place) => !place.isConditional && !place.isFinal && place.simple.words[0] === EXEC)
    .map((place) => `exec kancayı bitirir, ardındaki satırlar hiç çalışmaz: ${lineOf(place)}`);
  const sets = places.filter((place) => UNSAFE_SET.test(lineOf(place))).map((place) => `${lineOf(place)} komutları çalıştırmaz ya da hatasını yutar`);
  const swallowed = steady.flatMap((place) => swallowText(place, shellBefore(places, body, place.simple.start)) ?? []);
  return [...exits, ...moves, ...sets, ...swallowed, ...execs].map((text) => ({ file, text }));
}

function bodyFindings(file: string, hook: Hook, body: string): { findings: Finding[]; places: Place[] } {
  try {
    const places = placesOf(parseShell(body));
    return { findings: flowFindings(file, hook, body, places), places };
  } catch (error) {
    if (!(error instanceof ShellSyntaxError)) throw error;
    return { findings: [{ file, text: `kanca kabuk betiği olarak okunamadı: ${error.message}` }], places: [] };
  }
}

function cwdOf(line: string): string {
  const value = line.match(CWD_OPTION)?.[1] ?? '';
  return value.replace(QUOTES, '').replace(DIR_EDGES, '');
}

// Every app with end-to-end tests must run them before a push, not just the first one written into the hook.
function e2eCoverageFindings(file: string, places: Place[], e2eDirs: string[]): Finding[] {
  const runs = places.filter((place) => !place.isConditional).map((place) => commandWords(place.simple).join(' '));
  const covered = new Set(runs.filter((line) => PRE_PUSH.command.test(line)).map(cwdOf));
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
  const body = bodyFindings(file, hook, await readText(path));
  const coverage = hook === PRE_PUSH ? e2eCoverageFindings(file, body.places, e2eDirs) : [];
  return [...findings, ...body.findings, ...coverage];
}

async function hooksPathFindings(root: string): Promise<Finding[]> {
  const { stdout } = await runCommand([GIT, GIT_CONFIG, '--get', 'core.hooksPath'], root);
  const value = stdout.trim();
  if (value !== '' && resolve(root, value) === resolve(root, HOOKS_DIR)) return [];
  return [{ file: '.git/config', text: `core.hooksPath ${HOOKS_DIR} olmalı (git config core.hooksPath ${HOOKS_DIR})` }];
}

// The findings for a pre-commit hook's text alone, as the setup step reads it.
export function preCommitFindings(body: string): string[] {
  return bodyFindings(`${HOOKS_DIR}/${PRE_COMMIT.name}`, PRE_COMMIT, body).findings.map((finding) => finding.text);
}

// Rules only hold if they run before every commit; commit messages only through commit-msg, end-to-end tests before push.
export async function gitHookFindings(root: string, apps: App[], gitRoot: string): Promise<Finding[]> {
  const e2eDirs = apps.filter((app) => app.scripts[E2E_SCRIPT] !== undefined).map((app) => relative(root, app.dir));
  const hooks = e2eDirs.length > 0 ? [PRE_COMMIT, COMMIT_MSG, PRE_PUSH] : [PRE_COMMIT, COMMIT_MSG];
  const perHook = await Promise.all(hooks.map((hook) => hookFindings(root, hook, e2eDirs)));
  return [...(await hooksPathFindings(gitRoot)), ...perHook.flat()];
}
