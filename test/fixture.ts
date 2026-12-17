import { existsSync } from 'node:fs';
import { mkdir, mkdtemp, readFile, symlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { GENERATED_IGNORE } from '#src/apps/project-config';
import { appProfile, PRETTIER_CONFIG, PRETTIER_IGNORE } from '#src/profile/app-profile';
import { settingsText } from '#src/profile/settings-text';
import { sheriffVersion } from '#src/profile/tool-versions';
import { MANIFEST_FILE, OXLINT_CONFIG } from '#src/source/known-names';
import { isRecord, parseJsonc } from '#src/source/parse-jsonc';
import { parseText, type ParsedSource } from '#src/source/parse-source';
import { runCommand } from '#src/source/run-command';
import { codeIndex, type CodeIndex } from '#src/steps/i18n/code-index';
import type { App, Finding, StepOutcome } from '#src/types';

export const CLI = join(import.meta.dirname, '..', 'src', 'cli.ts');
// rwxr-xr-x: what a git hook or a tool's binary needs to run.
export const EXECUTABLE = 0o755;

const SHERIFF_MODULES = join(import.meta.dirname, '..', 'node_modules');

export async function makeProject(files: Record<string, string>): Promise<string> {
  const dir = await mkdtemp(join(tmpdir(), 'sheriff-test-'));
  await Promise.all(
    Object.entries(files).map(async ([path, text]) => {
      await mkdir(dirname(join(dir, path)), { recursive: true });
      await writeFile(join(dir, path), text);
    }),
  );
  // Steps read their file list from git, as they do in a real project.
  await runCommand(['git', 'init', '-q'], dir);
  return dir;
}

export function makeApp(dir: string, overrides: Partial<App> = {}): App {
  return {
    name: 'web',
    dir,
    sourceDirs: ['src'],
    hasReact: true,
    dependencies: [],
    localesDirs: [],
    aliases: [],
    ignore: GENERATED_IGNORE,
    externalNames: [],
    lintExceptions: [],
    nestedApps: [],
    scripts: {},
    ...overrides,
  };
}

export function parse(path: string, lines: string[]): ParsedSource {
  return parseText(path, lines.join('\n'));
}

const LINKED_TOOLS = ['.bin', 'vitest', 'typescript'];

// Steps that run an app's own tools find them in node_modules; sheriff's copies stand in, but caches stay in the fixture's own folder.
export async function linkTools(dir: string): Promise<void> {
  await mkdir(join(dir, 'node_modules'), { recursive: true });
  await Promise.all(LINKED_TOOLS.map((name) => symlink(join(SHERIFF_MODULES, name), join(dir, 'node_modules', name))));
}

// The root's devDependency on sheriff, installed where `bun install` would put it, so the install check finds it.
export async function linkSheriff(dir: string): Promise<void> {
  await symlink(join(import.meta.dirname, '..'), join(dir, 'node_modules', 'sheriff'));
}

export function findingsOf(outcome: StepOutcome): Finding[] {
  if (Array.isArray(outcome)) return outcome;
  if ('reason' in outcome) throw new Error(`step did not apply: ${outcome.reason}`);
  return outcome.findings;
}

// An app's code index held in memory: relative imports resolve to the files given, with or without `.ts`.
export function indexOf(files: Record<string, string[]>): CodeIndex {
  const sources = Object.entries(files).map(([path, lines]) => parse(path, lines));
  const paths = new Set(sources.map((source) => source.path));
  return codeIndex(sources, [], (target) => [`${target}.ts`, target].find((path) => paths.has(path)) ?? null);
}

// The tools a generated profile asks the app to install, pinned as `sheriff sync` pins them.
export function pinnedTools(names: string[] = ['oxlint', 'oxlint-tsgolint', 'prettier', '@ianvs/prettier-plugin-sort-imports']): Record<string, string> {
  return Object.fromEntries(names.map((name) => [name, sheriffVersion(name)]));
}

// Writes the app's generated settings, ignore list and scripts as `sheriff sync` would, leaving out the files a test writes itself.
export async function writeProfile(app: App, kept: string[] = []): Promise<void> {
  const profile = await appProfile(app);
  const files = [
    [OXLINT_CONFIG, profile.oxlint],
    [PRETTIER_CONFIG, profile.prettier],
  ] as const;
  await Promise.all(files.filter(([file]) => !kept.includes(file)).map(async ([file, value]) => writeFile(join(app.dir, file), await settingsText(value))));
  if (!kept.includes(PRETTIER_IGNORE)) await writeFile(join(app.dir, PRETTIER_IGNORE), profile.prettierIgnore);
  const manifestPath = join(app.dir, MANIFEST_FILE);
  if (existsSync(manifestPath) && !kept.includes(MANIFEST_FILE)) {
    const manifest = parseJsonc(await readFile(manifestPath, 'utf8'));
    if (isRecord(manifest))
      await writeFile(
        manifestPath,
        JSON.stringify({ ...manifest, scripts: { ...(isRecord(manifest['scripts']) ? manifest['scripts'] : {}), ...profile.scripts } }),
      );
  }
}
