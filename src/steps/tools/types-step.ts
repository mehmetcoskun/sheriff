import { existsSync, realpathSync } from 'node:fs';
import { relative, resolve } from 'node:path';
import { missingAstroTypes } from '#src/apps/astro-types';
import { checkedConfig } from '#src/apps/checked-config';
import { tsconfigProjects, type TsconfigProject } from '#src/apps/tsconfig-projects';
import { appBin } from '#src/source/app-bin';
import { MANIFEST_FILE, TSC, TSCONFIG_FILE } from '#src/source/known-names';
import { projectFiles } from '#src/source/project-files';
import { runCommand } from '#src/source/run-command';
import { TYPESCRIPT_FILE } from '#src/source/typescript-files';
import type { App, Finding, Step } from '#src/types';
import { matches, tail, unique } from './tool-output';
import { splitListedFiles, uncoveredFindings, type ProjectRun } from './types-coverage';

const TSC_ERROR = /^(\S+?)\((\d+),(\d+)\): error (.*)$/;

// Incremental builds are turned off so the check writes no .tsbuildinfo into the app.
const TSC_FLAGS = ['--noEmit', '--pretty', 'false', '--incremental', 'false', '--composite', 'false', '--listFiles'];

async function checkProject(tsc: string, app: App, project: TsconfigProject): Promise<ProjectRun> {
  const { code, output } = await checkedConfig(app, project, (config) => runCommand([tsc, ...TSC_FLAGS, '-p', config], app.dir));
  const { files, rest } = splitListedFiles(output);
  if (code === 0) return { findings: [], files };
  const errors = matches(rest, TSC_ERROR, tscError);
  return { findings: errors.length > 0 ? errors.map((error) => ({ ...error, file: appRelative(app.dir, error.file) })) : tail(rest), files };
}

function tscError(match: RegExpMatchArray): Finding {
  const [, file = '', line = '', column = '', text = ''] = match;
  return { file, line: Number(line), column: Number(column), text };
}

// tsc may print a path through a linked parent folder, so both sides are compared as real paths.
function appRelative(appDir: string, file: string): string {
  const absolute = resolve(appDir, file);
  return relative(realpathSync(appDir), existsSync(absolute) ? realpathSync(absolute) : absolute);
}

// The app's own TypeScript checks every project of its tsconfig, so a missing or no-op typecheck script cannot hide errors.
export const typesStep: Step = {
  key: 'types',
  isInstallNeeded: true,
  title: 'TypeScript tip kontrolü',
  run: async (app, root) => {
    const unsynced = missingAstroTypes(app);
    if (unsynced.length > 0) return unsynced;
    const graph = await tsconfigProjects(app.dir);
    const appFiles = await projectFiles(app);
    // Only a TypeScript app needs a tsconfig; a plain JavaScript tool has nothing to type-check.
    if (!graph && !appFiles.some((path) => TYPESCRIPT_FILE.test(path))) return { reason: 'TypeScript dosyası yok' };
    if (!graph) return [{ file: TSCONFIG_FILE, text: 'tsconfig.json yok; tip kontrolü yapılamıyor' }];
    const missing = graph.missing.map((file) => ({ file, text: 'tsconfig referansı bulunamadı; bu proje denetlenemiyor' }));
    const tsc = appBin(app.dir, root, TSC);
    if (!tsc) return [...missing, { file: MANIFEST_FILE, text: 'typescript kurulu değil; tip kontrolü yapılamıyor' }];
    const runs = await Promise.all(graph.projects.map((project) => checkProject(tsc, app, project)));
    // A file shared by two projects reports the same error twice.
    return [...missing, ...unique(runs.flatMap((run) => run.findings)), ...uncoveredFindings(app.dir, appFiles, runs)];
  },
};
