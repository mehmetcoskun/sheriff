import { join, relative } from 'node:path';
import { MANIFEST_FILE, REPO_PROJECT } from '#src/source/known-names';
import type { Discovery } from './apps/discover-apps';
import type { CliOptions } from './cli-options';
import { reportProgress } from './report/progress';
import { missingDependencies } from './source/app-bin';
import { ToolTimeout } from './source/run-command';
import { APP_STEPS, REPO_STEPS } from './steps/all-steps';
import { setupStep } from './steps/setup/setup-step';
import { packagesStep } from './steps/tools/packages-step';
import { oneToolError, toolError } from './steps/tools/tool-output';
import type { App, Finding, Report, Step, StepOutcome, StepResult } from './types';

const MS_PER_SECOND = 1000;

// Every app discovery found, so a step can read what another app defines, such as its translations.
type RunContext = { root: string; isJson: boolean; apps: App[] };

function failureText(error: unknown): string {
  return error instanceof ToolTimeout ? error.message : `denetim çalışmadı: ${String(error)}`;
}

async function runStep(step: Step, app: App, project: string, context: RunContext): Promise<StepResult> {
  reportProgress(context.isJson, { project, key: step.key, state: 'start' });
  const started = performance.now();
  // Whatever breaks inside a step is the check's own failure, never a rule the code broke.
  const outcome = await step.run(app, context.root, context.apps).catch((error: unknown) => [toolError(failureText(error))]);
  const seconds = Math.round((performance.now() - started) / MS_PER_SECOND);
  const result = toResult(outcome, seconds);
  reportProgress(context.isJson, {
    project,
    key: step.key,
    state: 'done',
    seconds,
    statuses: { [step.key]: progressStatus(result) },
  });
  return result;
}

// R12.4: Karne's live list counts violations and tool errors apart and shows why a step does not apply, as the final report does.
export function progressStatus(result: StepResult): Record<string, unknown> {
  const toolErrors = result.items.filter((finding) => finding.isToolError === true).length;
  return {
    status: result.status,
    count: result.count,
    ...(result.isToolError ? { isToolError: true, toolErrors } : {}),
    ...(result.reason === undefined ? {} : { reason: result.reason }),
  };
}

function toResult(outcome: StepOutcome, seconds: number): StepResult {
  if ('reason' in outcome) return { status: 'na', count: 0, items: [], seconds, reason: outcome.reason };
  const [all, notes] = Array.isArray(outcome) ? [outcome, []] : [outcome.findings, outcome.notes];
  const findings = oneToolError(all);
  const isToolError = findings.some((finding) => finding.isToolError === true);
  const result: StepResult = {
    status: findings.length === 0 ? 'pass' : 'fail',
    count: findings.length,
    items: findings,
    seconds,
    ...(isToolError ? { isToolError } : {}),
  };
  return notes.length > 0 ? { ...result, notes } : result;
}

const NOT_INSTALLED = 'bağımlılıklar kurulu değil: bun install';
const LISTED_MISSING = 5;

function notInstalledText(missing: string[]): string {
  const listed = missing.slice(0, LISTED_MISSING).join(', ');
  return `${NOT_INSTALLED} (eksik: ${listed}${missing.length > LISTED_MISSING ? ` ve ${missing.length - LISTED_MISSING} paket daha` : ''})`;
}

// One red for the missing install instead of a red from every tool that cannot find its dependencies.
function guarded(step: Step, missing: string[]): Step {
  if (missing.length === 0) return step;
  if (step.isInstallNeeded) return { ...step, run: () => Promise.resolve({ reason: NOT_INSTALLED }) };
  if (step.key !== packagesStep.key) return step;
  return { ...step, run: async (...args) => withFinding(await step.run(...args), { file: MANIFEST_FILE, text: notInstalledText(missing) }) };
}

function withFinding(outcome: StepOutcome, finding: Finding): StepOutcome {
  if ('reason' in outcome) return [finding];
  return Array.isArray(outcome) ? [finding, ...outcome] : { ...outcome, findings: [finding, ...outcome.findings] };
}

async function runAppSteps(app: App, context: RunContext): Promise<Record<string, StepResult>> {
  const missing = missingDependencies(app.dir, context.root);
  return runSteps(
    APP_STEPS.map((step) => guarded(step, missing)),
    app,
    app.name,
    context,
  );
}

async function runSteps(steps: Step[], app: App, project: string, context: RunContext): Promise<Record<string, StepResult>> {
  const results = await Promise.all(steps.map(async (step) => [step.key, await runStep(step, app, project, context)] as const));
  return Object.fromEntries(results);
}

function repoApp(root: string): App {
  return {
    name: REPO_PROJECT,
    dir: root,
    sourceDirs: [],
    hasReact: false,
    dependencies: [],
    localesDirs: [],
    aliases: [],
    ignore: [],
    externalNames: [],
    lintExceptions: [],
    nestedApps: [],
    scripts: {},
  };
}

// Discovery problems are reported like any other step, so a missing app turns the run red instead of shrinking it.
function discoveryStep(problems: Finding[], notes: Finding[]): Step {
  const outcome = notes.length > 0 ? { findings: problems, notes } : problems;
  return { key: 'discovery', title: 'Uygulamalar bulundu, sheriff.json geçerli', run: () => Promise.resolve(outcome) };
}

// In hook mode the apps are checked in a snapshot of the commit while git metadata stays in the repository.
export type Roots = { repo: string; apps: string };

export async function runChecks(roots: Roots, discovery: Discovery, options: CliOptions): Promise<Report> {
  const { only, isJson } = options;
  const root = roots.repo;
  const appContext = { root: roots.apps, isJson, apps: discovery.apps };
  const toRepo = (dir: string): string => join(root, relative(roots.apps, dir));
  const apps = discovery.apps.filter((app) => !only || app.name === only);
  const setup = setupStep(discovery.apps, root);
  const repoSteps = [discoveryStep(discovery.problems, discovery.notes ?? []), setup, ...REPO_STEPS];
  const projects = [...apps.map((app) => app.name), REPO_PROJECT];
  reportProgress(isJson, { projects });
  const appResults = await Promise.all(apps.map(async (app) => [app.name, await runAppSteps(app, appContext)] as const));

  // Setup reads the hook files and the root manifest the commit will carry, so it runs where the apps are checked.
  const [gitResults, setupResults] = await Promise.all([
    runSteps(
      repoSteps.filter((step) => step !== setup),
      repoApp(root),
      REPO_PROJECT,
      { root, isJson, apps: discovery.apps },
    ),
    runSteps([setup], repoApp(roots.apps), REPO_PROJECT, appContext),
  ]);
  const repoResults = Object.fromEntries(
    repoSteps.flatMap((step) => {
      const result = gitResults[step.key] ?? setupResults[step.key];
      return result ? [[step.key, result]] : [];
    }),
  );
  return {
    root,
    ranAt: new Date().toISOString(),
    projects,
    paths: Object.fromEntries([...apps.map((app) => [app.name, toRepo(app.dir)]), [REPO_PROJECT, root]]),
    steps: Object.fromEntries([...APP_STEPS, ...repoSteps].map((step) => [step.key, step.title])),
    results: { ...Object.fromEntries(appResults), [REPO_PROJECT]: repoResults },
  };
}

export function hasFailure(report: Report): boolean {
  return Object.values(report.results).some((steps) => Object.values(steps).some((result) => result.status === 'fail'));
}
