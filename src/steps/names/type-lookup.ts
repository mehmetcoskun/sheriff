import { fileURLToPath } from 'node:url';
import { checkedConfig } from '#src/apps/checked-config';
import type { TsconfigProject } from '#src/apps/tsconfig-projects';
import { runCommand } from '#src/source/run-command';
import type { App } from '#src/types';

export const TYPE_QUERY = 'type';
export const TARGET_QUERY = 'target';
export const ORIGIN_QUERY = 'origin';
export const PROPS_QUERY = 'props';
export const LITERAL_QUERY = 'literal';
export const CONTRACT_QUERY = 'contract';
export type QueryKind = typeof TYPE_QUERY | typeof TARGET_QUERY | typeof ORIGIN_QUERY | typeof PROPS_QUERY | typeof LITERAL_QUERY | typeof CONTRACT_QUERY;
// `context` (literal queries): what the string is judged against: the expected type of its place, the other side of `===`, or the switch's subject.
export type TypeQuery = { kind: QueryKind; file: string; name: string; start: number; end: number; isPlatformMember?: boolean; context?: string };
export type Target = { file: string; end: number };
// The package interface member a method implements: how many positional parameters it fixes, and whether the method's type fits it.
type Contract = { count: number; isAssignable: boolean; file: string };
// contract: the package member a method implements (null when none fixes its signature); targets: where a forwarded or destructured name lands, or a component's props are declared; sources: what a forwarded value was declared as; inherited: the member a declaration restates; isNamed: the type a string meets lists that very string, so the type is its name.
export type Answer = TypeQuery & {
  type?: string | null;
  targets?: Target[];
  sources?: Target[];
  inherited?: Target[];
  isNamed?: boolean;
  contract?: Contract | null;
};
// Files no tsconfig project holds cannot be judged; they are named instead of silently dropped.
export type Lookup = { answers: Answer[]; problem: string | null; unchecked: string[]; unmatched: TypeQuery[] };

// Why a step that asks the checker does not apply.
export const NO_TYPESCRIPT_PROJECT = 'TypeScript projesi yok';
export const NO_TYPESCRIPT = 'typescript kurulu değil';
// A failing checker prints its stack last; the head of a long output says nothing about why.
const PROBLEM_LINES = 5;
const WORKER = fileURLToPath(new URL('type-names-worker.mjs', import.meta.url));

type RawAnswer = Answer & { isFound: boolean; isInProgram?: boolean };

function isRawAnswer(value: unknown): value is RawAnswer {
  if (typeof value !== 'object' || value === null) return false;
  return (
    'kind' in value && 'file' in value && 'name' in value && 'start' in value && 'end' in value && 'isFound' in value && typeof value.isFound === 'boolean'
  );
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
  const seen = new Set<string>();
  let pending: RawAnswer[] = queries.map((query) => ({ ...query, isFound: false }));
  for (const project of projects) {
    if (pending.length === 0) break;
    const result = await lookupProject(app, project, typescriptDir, pending);
    if (typeof result === 'string') return { answers, problem: `${project.path}: ${result}`, unchecked: [], unmatched: [] };
    answers.push(...result.filter((answer) => answer.isFound));
    pending = result.filter((answer) => !answer.isFound);
    for (const answer of pending) if (answer.isInProgram === true) seen.add(answer.file);
  }
  // A file some program held but whose name was not found points at a position mismatch, not a missing project.
  const unmatched = pending.filter((query) => seen.has(query.file));
  return { answers, problem: null, unchecked: [...new Set(pending.filter((query) => !seen.has(query.file)).map((query) => query.file))], unmatched };
}
