import { realpathSync } from 'node:fs';
import { join, relative } from 'node:path';
import { tsconfigProjects } from '#src/apps/tsconfig-projects';
import { appPackage } from '#src/source/app-bin';
import { DECLARATION_FILE, PROJECT_CONFIG_FILE, TSCONFIG_FILE, TYPESCRIPT_PACKAGE } from '#src/source/known-names';
import { parseSource, type ParsedSource, type Position } from '#src/source/parse-source';
import { projectFiles } from '#src/source/project-files';
import { TYPESCRIPT_FILE } from '#src/source/typescript-files';
import { toolError } from '#src/steps/tools/tool-output';
import type { Finding, Step } from '#src/types';
import { booleanCandidates, destructuredKeys, forwardSites, type Candidate } from './boolean-candidates';
import { mirroredNames } from './forwarded-names';
import { propsQueries } from './props-types';
import {
  lookupTypes,
  NO_TYPESCRIPT,
  NO_TYPESCRIPT_PROJECT,
  ORIGIN_QUERY,
  PROPS_QUERY,
  TARGET_QUERY,
  TYPE_QUERY,
  type Answer,
  type Lookup,
  type QueryKind,
  type TypeQuery,
} from './type-lookup';

const NULLISH = new Set(['undefined', 'null']);
const BOOLEAN_PARTS = new Set(['boolean', 'true', 'false']);
const UNION = ' | ';

// `boolean | undefined` is still a yes/no answer, only an optional one.
function isBooleanType(type: string): boolean {
  const parts = type.split(UNION).filter((part) => !NULLISH.has(part));
  return parts.length > 0 && parts.every((part) => BOOLEAN_PARTS.has(part));
}

const targetKey = (target: { file: string; end: number }): string => `${target.file}:${target.end}`;

type FileNames = { source: ParsedSource; candidates: Candidate[]; keys: Candidate[] };

// A name may be declared in one file and handed on in another, so forwarding sites are looked for under every candidate name of the app.
function appQueries(appDir: string, sources: ParsedSource[], externalNames: Set<string>): TypeQuery[] {
  const perFile: FileNames[] = sources.map((source) => ({
    source,
    candidates: booleanCandidates(source, externalNames),
    keys: destructuredKeys(source),
  }));
  const names = new Set(perFile.flatMap(({ candidates, keys }) => [...candidates, ...keys].map((candidate) => candidate.name)));
  return perFile.flatMap(({ source, candidates, keys }) => {
    const file = join(appDir, source.path);
    const query =
      (kind: QueryKind) =>
      (candidate: Candidate): TypeQuery => ({ ...candidate, kind, file });
    const sites = forwardSites(source, names).map(query(TARGET_QUERY));
    return [...candidates.map(query(TYPE_QUERY)), ...sites, ...keys.map(query(ORIGIN_QUERY)), ...propsQueries(source).map(query(PROPS_QUERY))];
  });
}

// Exceptions the app chose stay visible beside the result, as do files the checker never saw.
function notesOf(appDir: string, externalNames: string[], lookup: Pick<Lookup, 'unchecked' | 'unmatched'>): Finding[] {
  const external = externalNames.map((name) => ({ file: PROJECT_CONFIG_FILE, text: `externalNames ile muaf (dış protokol adı): ${name}` }));
  const outside = lookup.unchecked.map((file) => ({ file: relative(appDir, file), text: 'hiçbir tsconfig projesinde değil; evet/hayır adları denetlenemedi' }));
  const unmatched = lookup.unmatched.map((query) => ({
    file: relative(appDir, query.file),
    text: `tip denetleyicisi adı bulamadı, denetlenemedi: ${query.name}`,
  }));
  return [...external, ...outside, ...unmatched];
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
    if (!graph || files.length === 0) return { reason: NO_TYPESCRIPT_PROJECT };
    const typescriptDir = appPackage(app.dir, root, TYPESCRIPT_PACKAGE);
    if (!typescriptDir) return { reason: NO_TYPESCRIPT };
    const appDir = realpathSync(app.dir);
    const externalNames = new Set(app.externalNames);
    const sources = await Promise.all(files.map((path) => parseSource(app, path)));
    const queries = appQueries(appDir, sources, externalNames);
    const lookup: Lookup =
      queries.length === 0 ? { answers: [], problem: null, unchecked: [], unmatched: [] } : await lookupTypes(app, graph.projects, typescriptDir, queries);
    const { answers, problem } = lookup;
    // A chain of hand-offs may pass through a local prop that is not boolean itself, such as a checkbox's `boolean | 'indeterminate'`.
    const mirrored = mirroredNames(answers);
    // HTML's own boolean attributes keep their names on a component's props: the very declarations the checker says a component takes.
    const props = new Set(answers.filter((answer) => answer.kind === PROPS_QUERY).flatMap((answer) => (answer.targets ?? []).map(targetKey)));
    const isPlatformProp = (answer: Answer): boolean => answer.isPlatformMember === true && props.has(targetKey(answer));
    const booleans = answers.filter(
      (answer) => answer.kind === TYPE_QUERY && typeof answer.type === 'string' && isBooleanType(answer.type) && !isPlatformProp(answer),
    );
    const positions = new Map(sources.map((source) => [join(appDir, source.path), source.at]));
    const findings = booleans.filter((answer) => !mirrored.has(answer)).map((answer) => toFinding(appDir, positions, answer));
    if (problem !== null) findings.push(toolError(`tip denetleyicisi çalışmadı: ${problem}`, TSCONFIG_FILE));
    return { findings, notes: notesOf(appDir, app.externalNames, lookup) };
  },
};
