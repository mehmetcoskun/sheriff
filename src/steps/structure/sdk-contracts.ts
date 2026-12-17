import { realpathSync } from 'node:fs';
import { join } from 'node:path';
import { tsconfigProjects } from '#src/apps/tsconfig-projects';
import { appPackage } from '#src/source/app-bin';
import { NODE_MODULES, TYPESCRIPT_PACKAGE } from '#src/source/known-names';
import type { ParsedSource } from '#src/source/parse-source';
import { TYPESCRIPT_FILE } from '#src/source/typescript-files';
import { CONTRACT_QUERY, lookupTypes, type Answer, type TypeQuery } from '#src/steps/names/type-lookup';
import type { App, Finding } from '#src/types';
import { contractCandidates, type ContractCandidate } from './params';

const SCOPED = '@';

// Function starts, per file, whose parameter count a package interface fixes; with a note for each so the exception stays in sight.
export type ContractExemptions = { starts: Map<string, Set<number>>; notes: Finding[] };

function packageOf(file: string): string {
  const [first = '', second = ''] = file.slice(file.lastIndexOf(`/${NODE_MODULES}/`) + NODE_MODULES.length + 2).split('/');
  return first.startsWith(SCOPED) ? `${first}/${second}` : first;
}

// Proven only when the checker finds the member in a package, the method's type fits it, and it takes no more parameters than the contract gives.
function isProven(answer: Answer, candidate: ContractCandidate): boolean {
  const { contract } = answer;
  return contract !== null && contract !== undefined && contract.isAssignable && candidate.count <= contract.count;
}

export async function contractExemptions(app: App, root: string, sources: ParsedSource[]): Promise<ContractExemptions> {
  const appDir = realpathSync(app.dir);
  const perFile = sources
    .filter((source) => TYPESCRIPT_FILE.test(source.path))
    .flatMap((source) => contractCandidates(source).map((candidate) => ({ source, candidate, file: join(appDir, source.path) })));
  const starts = new Map<string, Set<number>>();
  if (perFile.length === 0) return { starts, notes: [] };
  const graph = await tsconfigProjects(app.dir);
  const typescriptDir = appPackage(app.dir, root, TYPESCRIPT_PACKAGE);
  if (!graph || !typescriptDir) return { starts, notes: [{ file: '', text: 'paket arayüzü imzası denetlenemedi (TypeScript projesi ya da paketi yok)' }] };
  const queries = perFile.map(({ candidate, file }): TypeQuery => ({
    kind: CONTRACT_QUERY,
    file,
    name: candidate.name,
    start: candidate.start,
    end: candidate.end,
  }));
  const lookup = await lookupTypes(app, graph.projects, typescriptDir, queries);
  const notes: Finding[] = lookup.problem === null ? [] : [{ file: '', text: `paket arayüzü imzası denetlenemedi: ${lookup.problem}` }];
  for (const { source, candidate, file } of perFile) {
    const answer = lookup.answers.find((found) => found.file === file && found.end === candidate.end);
    if (!answer || !isProven(answer, candidate)) continue;
    starts.set(source.path, (starts.get(source.path) ?? new Set()).add(candidate.functionStart));
    const contract = packageOf(answer.contract?.file ?? '');
    notes.push({
      file: source.path,
      ...source.at(candidate.start),
      text: `istisna: ${candidate.name} ${candidate.count} parametre; imzayı ${contract} arayüzü belirliyor`,
    });
  }
  return { starts, notes };
}
