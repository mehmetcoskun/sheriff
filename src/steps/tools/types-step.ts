import { existsSync, realpathSync } from 'node:fs';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, parse, relative, resolve } from 'node:path';
import { tsconfigProjects, type TsconfigProject } from '#src/apps/tsconfig-projects';
import { appBin } from '#src/source/app-bin';
import { projectFiles } from '#src/source/project-files';
import { runCommand, type CommandOutput } from '#src/source/run-command';
import { TYPESCRIPT_FILE } from '#src/source/typescript-files';
import type { App, Step } from '#src/types';
import { located, matches, tail, unique } from './tool-output';
import { splitListedFiles, uncoveredFindings, type ProjectRun } from './types-coverage';

const TSC_ERROR = /^(\S+?)\((\d+),\d+\): error (.*)$/;

// Incremental builds are turned off so the check writes no .tsbuildinfo into the app.
const TSC_FLAGS = ['--noEmit', '--pretty', 'false', '--incremental', 'false', '--composite', 'false', '--listFiles'];

// A project with references would read its neighbours' build output; an overlay without references reads their source, whose folders lie outside the project's own rootDir.
async function checkedConfig(app: App, project: TsconfigProject, check: (config: string) => Promise<CommandOutput>): Promise<CommandOutput> {
  if (project.references.length === 0) return check(project.path);
  const dir = await mkdtemp(join(tmpdir(), 'sheriff-tsconfig-'));
  try {
    const compilerOptions = { rootDir: parse(app.dir).root };
    await writeFile(join(dir, 'tsconfig.json'), JSON.stringify({ extends: join(app.dir, project.path), compilerOptions, references: [] }));
    return await check(join(dir, 'tsconfig.json'));
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
}

async function checkProject(tsc: string, app: App, project: TsconfigProject): Promise<ProjectRun> {
  const { code, output } = await checkedConfig(app, project, (config) => runCommand([tsc, ...TSC_FLAGS, '-p', config], app.dir));
  const { files, rest } = splitListedFiles(output);
  if (code === 0) return { findings: [], files };
  const errors = matches(rest, TSC_ERROR, located);
  return { findings: errors.length > 0 ? errors.map((error) => ({ ...error, file: appRelative(app.dir, error.file) })) : tail(rest), files };
}

// tsc may print a path through a linked parent folder, so both sides are compared as real paths.
function appRelative(appDir: string, file: string): string {
  const absolute = resolve(appDir, file);
  return relative(realpathSync(appDir), existsSync(absolute) ? realpathSync(absolute) : absolute);
}

// The app's own TypeScript checks every project of its tsconfig, so a missing or no-op typecheck script cannot hide errors.
export const typesStep: Step = {
  key: 'types',
  title: 'TypeScript tip kontrolü',
  run: async (app, root) => {
    const graph = await tsconfigProjects(app.dir);
    const appFiles = await projectFiles(app);
    // Only a TypeScript app needs a tsconfig; a plain JavaScript tool has nothing to type-check.
    if (!graph && !appFiles.some((path) => TYPESCRIPT_FILE.test(path))) return { reason: 'TypeScript dosyası yok' };
    if (!graph) return [{ file: 'tsconfig.json', text: 'tsconfig.json yok; tip kontrolü yapılamıyor' }];
    const missing = graph.missing.map((file) => ({ file, text: 'tsconfig referansı bulunamadı; bu proje denetlenemiyor' }));
    const tsc = appBin(app.dir, root, 'tsc');
    if (!tsc) return [...missing, { file: 'package.json', text: 'typescript kurulu değil; tip kontrolü yapılamıyor' }];
    const runs = await Promise.all(graph.projects.map((project) => checkProject(tsc, app, project)));
    // A file shared by two projects reports the same error twice.
    return [...missing, ...unique(runs.flatMap((run) => run.findings)), ...uncoveredFindings(app.dir, appFiles, runs)];
  },
};
