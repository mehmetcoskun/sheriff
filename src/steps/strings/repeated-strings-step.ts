import { realpathSync } from 'node:fs';
import { join, relative } from 'node:path';
import { tsconfigProjects } from '#src/apps/tsconfig-projects';
import { appPackage } from '#src/source/app-bin';
import { DECLARATION_FILE, TSCONFIG_FILE, TYPESCRIPT_PACKAGE } from '#src/source/known-names';
import { parseSource } from '#src/source/parse-source';
import { projectFiles } from '#src/source/project-files';
import { TEST_CODE_FILE } from '#src/source/test-files';
import { TYPESCRIPT_FILE } from '#src/source/typescript-files';
import { LITERAL_QUERY, lookupTypes, NO_TYPESCRIPT, NO_TYPESCRIPT_PROJECT, type Answer, type TypeQuery } from '#src/steps/names/type-lookup';
import { toolError } from '#src/steps/tools/tool-output';
import type { Finding, Step } from '#src/types';
import { stringSites, type StringSite } from './string-sites';
import { translationKeys } from './translation-keys';

type Placed = StringSite & { path: string };

// The places a finding names beside its own; the rest are counted.
const SHOWN_PLACES = 4;
const MIN_REPEATS = 2;

function placeOf(site: Placed): string {
  return `${site.path}:${String(site.line)}`;
}

function repeated(sites: Placed[]): Map<string, Placed[]> {
  const groups = new Map<string, Placed[]>();
  for (const site of sites) groups.set(site.value, [...(groups.get(site.value) ?? []), site]);
  return new Map([...groups].filter(([, group]) => group.length >= MIN_REPEATS));
}

function toFinding(value: string, group: Placed[]): Finding {
  const [first, ...others] = group;
  const shown = others.slice(0, SHOWN_PLACES).map(placeOf);
  const more = others.length > SHOWN_PLACES ? `, +${String(others.length - SHOWN_PLACES)}` : '';
  const text = `tekrar eden yazı '${value}' ${String(group.length)} yerde (ayrıca ${shown.join(', ')}${more}); adlı bir sabite taşınmalı`;
  return { file: first?.path ?? '', line: first?.line, text };
}

// R10.0: only a place the checker answered and found not to be a member of its own type counts; a place it could not see proves nothing.
function provenPlaces(appDir: string, sites: Placed[], answers: Answer[]): Placed[] {
  const free = new Set(answers.filter((answer) => answer.isNamed === false).map((answer) => `${answer.file}:${String(answer.start)}`));
  return sites.filter((site) => free.has(`${join(appDir, site.path)}:${String(site.start)}`));
}

export const repeatedStringsStep: Step = {
  key: 'strings',
  isInstallNeeded: true,
  title: 'Tekrar eden yazı adlı sabittir',
  run: async (app, root, apps = [app]) => {
    const graph = await tsconfigProjects(app.dir);
    // Translation files hold the texts themselves; their wording is the i18n check's business.
    const isLocale = (path: string): boolean => app.localesDirs.some((dir) => path.startsWith(`${dir}/`));
    const files = (await projectFiles(app)).filter(
      (path) => TYPESCRIPT_FILE.test(path) && !DECLARATION_FILE.test(path) && !TEST_CODE_FILE.test(path) && !isLocale(path),
    );
    if (!graph || files.length === 0) return { reason: NO_TYPESCRIPT_PROJECT };
    const typescriptDir = appPackage(app.dir, root, TYPESCRIPT_PACKAGE);
    if (!typescriptDir) return { reason: NO_TYPESCRIPT };
    const appDir = realpathSync(app.dir);
    const sources = await Promise.all(files.map((path) => parseSource(app, path)));
    const sites = sources.flatMap((source) => stringSites(source).map((site) => ({ ...site, path: source.path })));
    const candidates = [...repeated(sites).values()].flat();
    const queries: TypeQuery[] = candidates.map((site) => ({ kind: LITERAL_QUERY, file: join(appDir, site.path), name: site.value, ...site }));
    const lookup = queries.length === 0 ? { answers: [], problem: null, unchecked: [] } : await lookupTypes(app, graph.projects, typescriptDir, queries);
    if (lookup.problem !== null) return [toolError(`tip denetleyicisi çalışmadı: ${lookup.problem}`, TSCONFIG_FILE)];
    const proven = provenPlaces(appDir, candidates, lookup.answers);
    const keys = proven.length === 0 ? new Set<string>() : await translationKeys(app, apps);
    const findings = [...repeated(proven.filter((site) => !keys.has(site.value)))].map(([value, group]) => toFinding(value, group));
    const notes = lookup.unchecked.map((file) => ({
      file: relative(appDir, file),
      text: 'hiçbir tsconfig projesinde değil; tekrar eden yazıları denetlenemedi',
    }));
    return notes.length > 0 ? { findings, notes } : findings;
  },
};
