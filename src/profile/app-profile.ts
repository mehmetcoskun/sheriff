import { existsSync } from 'node:fs';
import { join } from 'node:path';
import { GENERATED_IGNORE } from '#src/apps/project-config';
import { detectRouter, type Router } from '#src/apps/router';
import { GLOB, PRETTIER_PACKAGE, TYPESCRIPT_PACKAGE } from '#src/source/known-names';
import { isRecord, parseJsonc } from '#src/source/parse-jsonc';
import { readText } from '#src/source/read-text';
import { hasTypeScript } from '#src/source/typescript-files';
import type { App } from '#src/types';
import { exceptionProblems } from './core-rules';
import { readLegacyPrettier } from './legacy-prettier';
import { NODE_PROFILE, oxlintProfile, REACT_PROFILE, type JsonObject } from './oxlint-profile';
import { prettierProfile, TAILWIND_CONFIG, TAILWIND_STYLESHEET } from './prettier-profile';
import { TAILWIND_PACKAGE, tailwindSetting, type TailwindPreference } from './tailwind-setting';
import { OXLINT_PACKAGE, toolRequirements, type ToolRequirement } from './tool-versions';

export const PRETTIER_CONFIG = '.prettierrc.json';
export const PRETTIER_IGNORE = '.prettierignore';
const ASTRO_PACKAGE = 'astro';
// Without a configured folder every `routes` folder is a TanStack route root.
const ANY_ROUTES = '**/routes/**';
const ALL_FILES = '.';

// Everything an app carries so its own tools run as sheriff's do: the two settings, the ignore list, its tools and scripts.
export type AppProfile = {
  oxlint: JsonObject;
  prettier: JsonObject;
  prettierIgnore: string;
  tools: ToolRequirement[];
  // A TypeScript app type-checks with its own compiler, in the version it chose; only its presence is required.
  typescript: string | null;
  scripts: Record<string, string>;
  // Why the profile could not be fully decided, such as a Tailwind stylesheet that cannot be told apart.
  problems: string[];
};

function routeGlob(router: Router | null): string | null {
  if (!router) return null;
  return router.root === null ? ANY_ROUTES : `${router.root}/**`;
}

// A sheriff.json pattern written for another app's folder means nothing here; one whose first folder this app has, or a wildcard one, applies.
function ownIgnores(app: App): string[] {
  return app.ignore.filter((pattern) => {
    if (GENERATED_IGNORE.includes(pattern)) return true;
    const [first = ''] = pattern.split('/');
    return GLOB.test(first) || existsSync(join(app.dir, first));
  });
}

async function readJson(path: string): Promise<JsonObject | null> {
  if (!existsSync(path)) return null;
  const value = parseJsonc(await readText(path));
  return isRecord(value) ? value : null;
}

// The Tailwind path the app names today, in the new file or the old one, so regenerating never moves it.
async function tailwindPreference(app: App): Promise<TailwindPreference> {
  const current = await readJson(join(app.dir, PRETTIER_CONFIG));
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

function scriptsOf(app: App): Record<string, string> {
  const dirs = app.sourceDirs.length > 0 ? app.sourceDirs.join(' ') : ALL_FILES;
  return { lint: `${OXLINT_PACKAGE} --type-aware --deny-warnings ${dirs}`, format: `${PRETTIER_PACKAGE} --write .` };
}

// The one place an app's lint and format settings come from: sheriff checks with this profile, and `sheriff sync` writes it into the app.
export async function appProfile(app: App): Promise<AppProfile> {
  const router = await detectRouter(app.dir, app.dependencies);
  const ignorePatterns = ownIgnores(app);
  const isTailwind = app.dependencies.includes(TAILWIND_PACKAGE);
  const tailwind = isTailwind ? await tailwindSetting(app, await tailwindPreference(app)) : { setting: null, problem: null };
  const prettierFacts = { hasAstro: app.dependencies.includes(ASTRO_PACKAGE), tailwind: tailwind.setting, isTailwind };
  const profile = app.hasReact ? REACT_PROFILE : NODE_PROFILE;
  // An exception that could loosen a core rule never reaches the setting; the config step names it.
  const exceptions = app.lintExceptions.filter((exception) => exceptionProblems(exception).length === 0);
  return {
    oxlint: oxlintProfile({ profile, routeGlob: routeGlob(router), ignorePatterns, exceptions }),
    prettier: prettierProfile(prettierFacts),
    prettierIgnore: `${ignorePatterns.join('\n')}\n`,
    tools: toolRequirements(prettierFacts),
    typescript: (await hasTypeScript(app)) ? TYPESCRIPT_PACKAGE : null,
    scripts: scriptsOf(app),
    problems: tailwind.problem ? [tailwind.problem] : [],
  };
}
