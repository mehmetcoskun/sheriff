import { mkdir, mkdtemp, symlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { GENERATED_IGNORE } from '#src/apps/project-config';
import { parseText, type ParsedSource } from '#src/source/parse-source';
import { runCommand } from '#src/source/run-command';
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

// Apps extend sheriff's profiles through node_modules/sheriff, as an installed copy would be reached.
export async function linkSheriff(dir: string): Promise<void> {
  await symlink(join(import.meta.dirname, '..'), join(dir, 'node_modules', 'sheriff'));
}

export function findingsOf(outcome: StepOutcome): Finding[] {
  if (Array.isArray(outcome)) return outcome;
  if ('reason' in outcome) throw new Error(`step did not apply: ${outcome.reason}`);
  return outcome.findings;
}
