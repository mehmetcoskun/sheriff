import { existsSync } from 'node:fs';
import { join } from 'node:path';
import { GENERATED_IGNORE } from '#src/apps/project-config';
import { detectRouter, type Router } from '#src/apps/router';
import { isAnchoredPattern } from '#src/source/ignore-match';
import { ASTRO_PACKAGE, GLOB, PRETTIER_PACKAGE, TYPESCRIPT_PACKAGE } from '#src/source/known-names';
import { readJsonObject } from '#src/source/read-json';
import { hasTypeScript } from '#src/source/typescript-files';
import type { App, LintException } from '#src/types';
import { astroSorterText } from './astro-sorter';
import { readLegacyPrettier } from './legacy-prettier';
import { exceptionFacts, exceptionProblems } from './lint-exceptions';
import { NODE_PROFILE, oxlintProfile, REACT_PROFILE, type JsonObject, type OxlintFacts } from './oxlint-profile';
import { astroParser, isSortedAstro, prettierProfile, TAILWIND_CONFIG, TAILWIND_STYLESHEET } from './prettier-profile';
import { TAILWIND_PACKAGE, tailwindSetting, type TailwindPreference } from './tailwind-setting';
import { OXLINT_PACKAGE, toolRequirements, type ToolRequirement } from './tool-versions';

export const PRETTIER_CONFIG = '.prettierrc.json';
export const PRETTIER_IGNORE = '.prettierignore';
// TanStack's own default routesDirectory, when neither tsr.config.json nor the Vite plugin names another.
const DEFAULT_ROUTES = 'src/routes';
// The ORMs whose entity files import each other by design.
const ORM_PACKAGES = ['typeorm', '@mikro-orm/core'];
const ALL_FILES = '.';
// oxlint reads these as well, but sheriff's lint does not; the app's own lint leaves them out too.
const UNLINTED_KINDS = ['**/*.vue', '**/*.svelte'];

// Everything an app carries so its own tools run as sheriff's do: the two settings, the ignore list, its tools and scripts.
export type AppProfile = {
  oxlint: JsonObject;
  // The same setting without the app's exceptions: sheriff lints with it and lets off only the findings an exception covers.
  checkedOxlint: JsonObject;
  // sheriff.json's exceptions for this app that hold, and why each of the others does not.
  exceptions: LintException[];
  exceptionProblems: { exception: LintException; problems: string[] }[];
  prettier: JsonObject;
  prettierIgnore: string;
  // The parser .astro files are formatted with, and sheriff's Astro sorter plugin the app keeps beside its setting (null when it needs none).
  astroParser: string;
  astroSorter: string | null;
  tools: ToolRequirement[];
  // A TypeScript app type-checks with its own compiler, in the version it chose; only its presence is required.
  typescript: string | null;
  scripts: Record<string, string>;
  // Why the profile could not be fully decided, such as a Tailwind stylesheet that cannot be told apart.
  problems: string[];
};

function routeGlob(router: Router | null): string | null {
  if (!router) return null;
  return `${router.root ?? DEFAULT_ROUTES}/**`;
}

// A sheriff.json pattern tied to a folder this app does not have means nothing here; a slashless name applies at any depth, as the referee reads it, and a wildcard one may match anywhere.
export function isWrittenIgnore(app: App, pattern: string): boolean {
  if (GENERATED_IGNORE.includes(pattern) || !isAnchoredPattern(pattern)) return true;
  const [first = ''] = pattern.replace(/^\//, '').split('/');
  return GLOB.test(first) || existsSync(join(app.dir, first));
}

function ownIgnores(app: App): string[] {
  return [...app.ignore.filter((pattern) => isWrittenIgnore(app, pattern)), ...app.nestedApps.map((folder) => `${folder}/**`)];
}

// The Tailwind path the app names today, in the new file or the old one, so regenerating never moves it.
async function tailwindPreference(app: App): Promise<TailwindPreference> {
  const current = await readJsonObject(join(app.dir, PRETTIER_CONFIG));
  const legacy = await readLegacyPrettier(app.dir);
  const pick = (key: keyof TailwindPreference): string | undefined => {
    const own = current?.[key];
    return typeof own === 'string' ? own : legacy?.shape?.keys.get(key);
  };
  const preference: TailwindPreference = {};
  for (const key of [TAILWIND_STYLESHEET, TAILWIND_CONFIG] as const) {
    const value = pick(key);
    if (value !== undefined) preference[key] = value;
  }
  return preference;
}

// Both tools read the whole app, as sheriff does; the setting and the ignore list keep out what sheriff keeps out.
function scriptsOf(): Record<string, string> {
  return { lint: `${OXLINT_PACKAGE} --type-aware --deny-warnings ${ALL_FILES}`, format: `${PRETTIER_PACKAGE} --write ${ALL_FILES}` };
}

// The one place an app's lint and format settings come from: sheriff checks with this profile, and `sheriff sync` writes it into the app.
export async function appProfile(app: App): Promise<AppProfile> {
  const router = await detectRouter(app.dir, app.dependencies);
  const ignorePatterns = ownIgnores(app);
  const isTailwind = app.dependencies.includes(TAILWIND_PACKAGE);
  const tailwind = isTailwind ? await tailwindSetting(app, await tailwindPreference(app)) : { setting: null, problem: null };
  const prettierFacts = { hasAstro: app.dependencies.includes(ASTRO_PACKAGE), tailwind: tailwind.setting, isTailwind };
  const profile = app.hasReact ? REACT_PROFILE : NODE_PROFILE;
  const facts: Omit<OxlintFacts, 'exceptions'> = {
    profile,
    routeGlob: routeGlob(router),
    ignorePatterns: [...ignorePatterns, ...UNLINTED_KINDS],
    hasEntities: ORM_PACKAGES.some((name) => app.dependencies.includes(name)),
  };
  const checkedOxlint = oxlintProfile({ ...facts, exceptions: [] });
  // Only an exception needs oxlint's rule list and the file list; an app without one never pays for them.
  const exceptionFactsOfApp = app.lintExceptions.length > 0 ? await exceptionFacts(app, checkedOxlint) : null;
  const judged = app.lintExceptions.map((exception) => ({ exception, problems: exceptionFactsOfApp ? exceptionProblems(exception, exceptionFactsOfApp) : [] }));
  // An exception that cannot stand never reaches the setting; the config step names it.
  const exceptions = judged.filter((entry) => entry.problems.length === 0).map((entry) => entry.exception);
  return {
    oxlint: oxlintProfile({ ...facts, exceptions }),
    checkedOxlint,
    exceptions,
    exceptionProblems: judged.filter((entry) => entry.problems.length > 0),
    prettier: prettierProfile(prettierFacts),
    astroParser: astroParser(prettierFacts),
    astroSorter: isSortedAstro(prettierFacts) ? await astroSorterText() : null,
    prettierIgnore: `${ignorePatterns.join('\n')}\n`,
    tools: toolRequirements(prettierFacts),
    typescript: (await hasTypeScript(app)) ? TYPESCRIPT_PACKAGE : null,
    scripts: scriptsOf(),
    problems: tailwind.problem ? [tailwind.problem] : [],
  };
}
