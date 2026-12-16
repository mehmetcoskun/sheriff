import { discoverApps } from './apps/discover-apps';
import { reportProgress } from './report/progress';
import { APP_STEPS, REPO_STEPS } from './steps/all-steps';
import type { App, Report, Step, StepOutcome, StepResult } from './types';

const MS_PER_SECOND = 1000;
const REPO_PROJECT = 'repo';

type RunContext = { root: string; isJson: boolean };

async function runStep(step: Step, app: App, project: string, context: RunContext): Promise<StepResult> {
  reportProgress(context.isJson, { project, key: step.key, state: 'start' });
  const started = performance.now();
  const outcome = await step.run(app, context.root).catch((error: unknown) => [{ file: '', text: `denetim çalışmadı: ${String(error)}` }]);
  const seconds = Math.round((performance.now() - started) / MS_PER_SECOND);
  const result = toResult(outcome, seconds);
  reportProgress(context.isJson, { project, key: step.key, state: 'done', seconds, statuses: { [step.key]: { status: result.status, count: result.count } } });
  return result;
}

function toResult(outcome: StepOutcome, seconds: number): StepResult {
  if ('reason' in outcome) return { status: 'na', count: 0, items: [], seconds, reason: outcome.reason };
  const [findings, notes] = Array.isArray(outcome) ? [outcome, []] : [outcome.findings, outcome.notes];
  const result: StepResult = { status: findings.length === 0 ? 'pass' : 'fail', count: findings.length, items: findings, seconds };
  return notes.length > 0 ? { ...result, notes } : result;
}

async function runSteps(steps: Step[], app: App, project: string, context: RunContext): Promise<Record<string, StepResult>> {
  const results = await Promise.all(steps.map(async (step) => [step.key, await runStep(step, app, project, context)] as const));
  return Object.fromEntries(results);
}

function repoApp(root: string): App {
  return { name: REPO_PROJECT, dir: root, sourceDirs: [], hasReact: false, dependencies: [], localesDir: null, aliases: [], ignore: [], scripts: {} };
}

export async function runChecks(root: string, only: string | null, isJson: boolean): Promise<Report> {
  const context = { root, isJson };
  const apps = (await discoverApps(root)).filter((app) => !only || app.name === only);
  const projects = [...apps.map((app) => app.name), REPO_PROJECT];
  reportProgress(isJson, { projects });
  const appResults = await Promise.all(apps.map(async (app) => [app.name, await runSteps(APP_STEPS, app, app.name, context)] as const));
  const repoResults = await runSteps(REPO_STEPS, repoApp(root), REPO_PROJECT, context);
  return {
    root,
    ranAt: new Date().toISOString(),
    projects,
    paths: Object.fromEntries([...apps.map((app) => [app.name, app.dir]), [REPO_PROJECT, root]]),
    steps: Object.fromEntries([...APP_STEPS, ...REPO_STEPS].map((step) => [step.key, step.title])),
    results: { ...Object.fromEntries(appResults), [REPO_PROJECT]: repoResults },
  };
}

export function hasFailure(report: Report): boolean {
  return Object.values(report.results).some((steps) => Object.values(steps).some((result) => result.status === 'fail'));
}
