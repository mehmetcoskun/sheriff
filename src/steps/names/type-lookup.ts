import { fileURLToPath } from 'node:url';
import { checkedConfig } from '#src/apps/checked-config';
import type { TsconfigProject } from '#src/apps/tsconfig-projects';
import { runCommand } from '#src/source/run-command';
import type { App } from '#src/types';

export const TYPE_QUERY = 'type';
export const TARGET_QUERY = 'target';
export const ORIGIN_QUERY = 'origin';
export const MEMBER_QUERY = 'member';
export type QueryKind = typeof TYPE_QUERY | typeof TARGET_QUERY | typeof ORIGIN_QUERY | typeof MEMBER_QUERY;
export type TypeQuery = { kind: QueryKind; file: string; name: string; start: number };
export type Target = { file: string; end: number };
export type Answer = TypeQuery & { type?: string | null; targets?: Target[] };
export type Lookup = { answers: Answer[]; problem: string | null };

// A failing checker prints its stack last; the head of a long output says nothing about why.
const PROBLEM_LINES = 5;
const WORKER = fileURLToPath(new URL('type-names-worker.mjs', import.meta.url));

type RawAnswer = Answer & { isFound: boolean };

function isRawAnswer(value: unknown): value is RawAnswer {
  if (typeof value !== 'object' || value === null) return false;
  return 'kind' in value && 'file' in value && 'name' in value && 'start' in value && 'isFound' in value && typeof value.isFound === 'boolean';
}

function parseAnswers(stdout: string): RawAnswer[] | null {
  try {
    const parsed: unknown = JSON.parse(stdout);
    if (typeof parsed !== 'object' || parsed === null || !('answers' in parsed) || !Array.isArray(parsed.answers)) return null;
    return parsed.answers.every(isRawAnswer) ? parsed.answers : null;
  } catch {
    return null;
  }
}

// The checker runs under node in the app's own TypeScript, so names are judged by the types the app really compiles with.
async function lookupProject(app: App, project: TsconfigProject, typescriptDir: string, queries: TypeQuery[]): Promise<RawAnswer[] | string> {
  const run = await checkedConfig(app, project, (config) => {
    const input = JSON.stringify({ typescriptDir, project: config, queries });
    return runCommand(['node', WORKER], app.dir, { input });
  });
  return (run.code === 0 ? parseAnswers(run.stdout) : null) ?? run.output.trim().split('\n').slice(-PROBLEM_LINES).join('\n');
}

// A file belongs to the first project whose program holds it; the next project is asked only about what is left.
export async function lookupTypes(app: App, projects: TsconfigProject[], typescriptDir: string, queries: TypeQuery[]): Promise<Lookup> {
  const answers: Answer[] = [];
  let pending = queries;
  for (const project of projects) {
    if (pending.length === 0) break;
    const result = await lookupProject(app, project, typescriptDir, pending);
    if (typeof result === 'string') return { answers, problem: `${project.path}: ${result}` };
    answers.push(...result.filter((answer) => answer.isFound));
    pending = result.filter((answer) => !answer.isFound);
  }
  return { answers, problem: null };
}
