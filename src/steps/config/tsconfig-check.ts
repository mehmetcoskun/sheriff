import { tsconfigProjects } from '#src/apps/tsconfig-projects';
import { appBin, missingDependencies } from '#src/source/app-bin';
import { MANIFEST_FILE, TSC, TSCONFIG_FILE } from '#src/source/known-names';
import { isRecord, parseJsonc } from '#src/source/parse-jsonc';
import { runCommand } from '#src/source/run-command';
import { hasTypeScript } from '#src/source/typescript-files';
import type { App, Finding } from '#src/types';

const REQUIRED_OPTIONS = ['noImplicitAny', 'strictNullChecks'];
// TypeScript 6 turned `strict` on by default; older compilers leave it off unless set.
const STRICT_DEFAULT_SINCE_MAJOR = 6;

async function strictByDefault(tsc: string, appDir: string): Promise<boolean> {
  const { stdout } = await runCommand([tsc, '--version'], appDir);
  const major = Number(/(\d+)\./.exec(stdout)?.[1] ?? 0);
  return major >= STRICT_DEFAULT_SINCE_MAJOR;
}

async function projectFindings(tsc: string, app: App, project: string, isStrictDefault: boolean): Promise<Finding[]> {
  const { code, stdout, output } = await runCommand([tsc, '--showConfig', '-p', project], app.dir);
  if (code !== 0) return [{ file: project, text: `tsconfig çözülemedi: ${output.trim().split('\n')[0] ?? ''}` }];
  const config = parseJsonc(stdout);
  const options = isRecord(config) && isRecord(config['compilerOptions']) ? config['compilerOptions'] : {};
  const strict = options['strict'] ?? isStrictDefault;
  const disabled = REQUIRED_OPTIONS.filter((option) => (options[option] ?? strict) !== true);
  return disabled.map((option) => ({ file: project, text: `etkin ${option} true olmalı (örtük any ve boş olabilecek değerler denetlenmeli)` }));
}

// Each referenced project is resolved on its own, because the solution tsconfig shows no options of its own.
export async function tsconfigFindings(app: App, root: string): Promise<Finding[]> {
  const graph = await tsconfigProjects(app.dir);
  if (!graph) return (await hasTypeScript(app)) ? [{ file: TSCONFIG_FILE, text: 'tsconfig.json yok' }] : [];
  const projects = graph.projects.map((project) => project.path);
  const tsc = appBin(app.dir, root, TSC);
  // Before `bun install` the packages step reports the one missing install.
  if (!tsc)
    return missingDependencies(app.dir, root).length === 0 ? [{ file: MANIFEST_FILE, text: 'typescript kurulu değil; tsconfig ayarı çözülemiyor' }] : [];
  const isStrictDefault = await strictByDefault(tsc, app.dir);
  return (await Promise.all(projects.map((project) => projectFindings(tsc, app, project, isStrictDefault)))).flat();
}
