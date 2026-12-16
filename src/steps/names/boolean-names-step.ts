import { realpathSync } from 'node:fs';
import { join, relative } from 'node:path';
import { tsconfigProjects } from '#src/apps/tsconfig-projects';
import { appPackage } from '#src/source/app-bin';
import { parseSource, type ParsedSource, type Position } from '#src/source/parse-source';
import { projectFiles } from '#src/source/project-files';
import { TYPESCRIPT_FILE } from '#src/source/typescript-files';
import type { Finding, Step } from '#src/types';
import { booleanCandidates, destructuredKeys, forwardedMembers, forwardSites, type Candidate } from './boolean-candidates';
import { mirroredNames } from './forwarded-names';
import { lookupTypes, MEMBER_QUERY, ORIGIN_QUERY, TARGET_QUERY, TYPE_QUERY, type Answer, type QueryKind, type TypeQuery } from './type-lookup';

const DECLARATION_FILE = /\.d\.[cm]?ts$/;
const NULLISH = new Set(['undefined', 'null']);
const BOOLEAN_PARTS = new Set(['boolean', 'true', 'false']);
const UNION = ' | ';

// `boolean | undefined` is still a yes/no answer, only an optional one.
function isBooleanType(type: string): boolean {
  const parts = type.split(UNION).filter((part) => !NULLISH.has(part));
  return parts.length > 0 && parts.every((part) => BOOLEAN_PARTS.has(part));
}

function fileQueries(appDir: string, source: ParsedSource): TypeQuery[] {
  const file = join(appDir, source.path);
  const candidates = booleanCandidates(source);
  const keys = destructuredKeys(source);
  const members = forwardedMembers(source);
  const sites = forwardSites(source, new Set([...candidates, ...keys, ...members].map((candidate) => candidate.name)));
  const query =
    (kind: QueryKind) =>
    (candidate: Candidate): TypeQuery => ({ ...candidate, kind, file });
  return [...candidates.map(query(TYPE_QUERY)), ...sites.map(query(TARGET_QUERY)), ...keys.map(query(ORIGIN_QUERY)), ...members.map(query(MEMBER_QUERY))];
}

function toFinding(appDir: string, positions: Map<string, (offset: number) => Position>, answer: Answer): Finding {
  const position = positions.get(answer.file)?.(answer.start);
  const text = `evet/hayır değeri (${answer.type ?? ''}) taşıyan ad: ${answer.name}; is, has ya da can ile başlamalı`;
  return { file: relative(appDir, answer.file), ...position, text };
}

export const booleanNamesStep: Step = {
  key: 'booleans',
  isInstallNeeded: true,
  title: 'Evet/hayır adları (tip denetleyicisiyle is/has/can)',
  run: async (app, root) => {
    const graph = await tsconfigProjects(app.dir);
    const files = (await projectFiles(app)).filter((path) => TYPESCRIPT_FILE.test(path) && !DECLARATION_FILE.test(path));
    // The types step already reports a missing tsconfig or TypeScript; a second red for the same cause says nothing new.
    if (!graph || files.length === 0) return { reason: 'TypeScript projesi yok' };
    const typescriptDir = appPackage(app.dir, root, 'typescript');
    if (!typescriptDir) return { reason: 'typescript kurulu değil' };
    const appDir = realpathSync(app.dir);
    const sources = await Promise.all(files.map((path) => parseSource(app.dir, path)));
    const queries = sources.flatMap((source) => fileQueries(appDir, source));
    if (queries.length === 0) return [];
    const { answers, problem } = await lookupTypes(app, graph.projects, typescriptDir, queries);
    // A chain of hand-offs may pass through a local prop that is not boolean itself, such as a checkbox's `boolean | 'indeterminate'`.
    const named = answers.filter((answer) => answer.kind === TYPE_QUERY);
    const ofKind = (kind: QueryKind): Answer[] => answers.filter((answer) => answer.kind === kind);
    const mirrored = mirroredNames(named, ofKind(TARGET_QUERY), [...ofKind(ORIGIN_QUERY), ...ofKind(MEMBER_QUERY)]);
    const booleans = named.filter((answer) => typeof answer.type === 'string' && isBooleanType(answer.type));
    const positions = new Map(sources.map((source) => [join(appDir, source.path), source.at]));
    const findings = booleans.filter((answer) => !mirrored.has(answer)).map((answer) => toFinding(appDir, positions, answer));
    return problem === null ? findings : [...findings, { file: 'tsconfig.json', text: `tip denetleyicisi çalışmadı: ${problem}` }];
  },
};
