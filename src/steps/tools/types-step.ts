import { tsconfigProjects } from '#src/apps/tsconfig-projects';
import { appBin } from '#src/source/app-bin';
import { runCommand } from '#src/source/run-command';
import type { Finding, Step } from '#src/types';
import { located, matches, tail } from './tool-output';

const TSC_ERROR = /^(\S+?)\((\d+),\d+\): error (.*)$/;

async function checkProject(tsc: string, appDir: string, project: string): Promise<Finding[]> {
  const { code, output } = await runCommand([tsc, '--noEmit', '--pretty', 'false', '-p', project], appDir);
  if (code === 0) return [];
  const errors = matches(output, TSC_ERROR, located);
  return errors.length > 0 ? errors : tail(output);
}

// The app's own TypeScript checks every project of its tsconfig, so a missing or no-op typecheck script cannot hide errors.
export const typesStep: Step = {
  key: 'types',
  title: 'TypeScript tip kontrolü',
  run: async (app, root) => {
    const projects = await tsconfigProjects(app.dir);
    if (!projects) return [{ file: 'tsconfig.json', text: 'tsconfig.json yok; tip kontrolü yapılamıyor' }];
    const tsc = appBin(app.dir, root, 'tsc');
    if (!tsc) return [{ file: 'package.json', text: 'typescript kurulu değil; tip kontrolü yapılamıyor' }];
    const perProject = (await Promise.all(projects.map((project) => checkProject(tsc, app.dir, project)))).flat();
    // A file shared by two projects reports the same error twice.
    return perProject.filter((finding, index) => perProject.findIndex((other) => JSON.stringify(other) === JSON.stringify(finding)) === index);
  },
};
