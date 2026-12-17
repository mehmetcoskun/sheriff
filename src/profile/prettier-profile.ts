import type { JsonObject } from './oxlint-profile';

const SORT_IMPORTS_PLUGIN = '@ianvs/prettier-plugin-sort-imports';
const ASTRO_PLUGIN = 'prettier-plugin-astro';
const TAILWIND_PLUGIN = 'prettier-plugin-tailwindcss';
export const TAILWIND_STYLESHEET = 'tailwindStylesheet';
export const TAILWIND_CONFIG = 'tailwindConfig';
const ASTRO_FILES = '*.astro';
const ASTRO_PARSER = 'astro';
// Tailwind's plugin sorts nothing in the tree prettier-plugin-astro 1.x builds; sheriff's own small plugin sorts static classes first, under its own parser.
export const ASTRO_SORTER_FILE = 'prettier-astro.mjs';
const ASTRO_SORTER = `./${ASTRO_SORTER_FILE}`;
const SORTED_ASTRO_PARSER = 'astro-sorted';
// The Astro override an earlier sheriff wrote for every Astro app; the generator now picks the parser, so either one is its own to replace.
export const GENERATED_ASTRO_OVERRIDES = [ASTRO_PARSER, SORTED_ASTRO_PARSER].map((parser) => ({ files: ASTRO_FILES, options: { parser } }));
const ASTRO_COMPILER = '@astrojs/compiler-rs';

// Tailwind 4 reads the stylesheet that imports it; Tailwind 3 reads its config file. Both paths are the app's own.
export type TailwindSetting = { key: typeof TAILWIND_STYLESHEET | typeof TAILWIND_CONFIG; path: string };

export type PrettierFacts = { hasAstro: boolean; tailwind: TailwindSetting | null; isTailwind: boolean };

// KK 1 and 13: the layout every file Prettier writes shares, generated settings included; written out so a local .editorconfig cannot make `prettier --write .` differ.
export const LAYOUT = { printWidth: 160, tabWidth: 2, useTabs: false, endOfLine: 'lf' } as const;
// In the order the generated .prettierrc.json has always had, so regenerating it changes nothing.
const SHARED = {
  printWidth: LAYOUT.printWidth,
  singleQuote: true,
  trailingComma: 'all',
  tabWidth: LAYOUT.tabWidth,
  useTabs: LAYOUT.useTabs,
  endOfLine: LAYOUT.endOfLine,
};
const IMPORT_ORDER = {
  importOrder: ['<BUILTIN_MODULES>', '<THIRD_PARTY_MODULES>', String.raw`^(@|#[\w-]*)/`, '^[.]'],
  importOrderTypeScriptVersion: '5.0.0',
  importOrderParserPlugins: ['typescript', 'jsx', 'decorators-legacy'],
};

export function isSortedAstro(facts: PrettierFacts): boolean {
  return facts.hasAstro && facts.isTailwind;
}

// The packages the app installs for Prettier: import sorting, Astro and what sheriff's Astro sorter reads, then Tailwind.
export function prettierPackages(facts: PrettierFacts): string[] {
  const astro = facts.hasAstro ? [ASTRO_PLUGIN, ...(isSortedAstro(facts) ? [ASTRO_COMPILER] : [])] : [];
  return [SORT_IMPORTS_PLUGIN, ...astro, ...(facts.isTailwind ? [TAILWIND_PLUGIN] : [])];
}

// Plugins in the order they must load: import sorting, then Astro, sheriff's Astro sorter, and Tailwind last, as its plugin requires.
function prettierPlugins(facts: PrettierFacts): string[] {
  const astro = facts.hasAstro ? [ASTRO_PLUGIN, ...(isSortedAstro(facts) ? [ASTRO_SORTER] : [])] : [];
  return [SORT_IMPORTS_PLUGIN, ...astro, ...(facts.isTailwind ? [TAILWIND_PLUGIN] : [])];
}

// The parser .astro files are read with, as the profile names it; the format step passes it by name.
export function astroParser(facts: PrettierFacts): string {
  return isSortedAstro(facts) ? SORTED_ASTRO_PARSER : ASTRO_PARSER;
}

// The app's whole Prettier setting; plugins are named by package so the app's own installed copies load them.
export function prettierProfile(facts: PrettierFacts): JsonObject {
  const profile: JsonObject = { ...SHARED, plugins: prettierPlugins(facts), ...IMPORT_ORDER };
  if (facts.tailwind) profile[facts.tailwind.key] = facts.tailwind.path;
  if (facts.hasAstro) profile['overrides'] = [{ files: ASTRO_FILES, options: { parser: astroParser(facts) } }];
  return profile;
}
