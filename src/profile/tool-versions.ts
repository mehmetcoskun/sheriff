import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { MANIFEST_FILE, PRETTIER_PACKAGE } from '#src/source/known-names';
import { packageDir } from '#src/source/package-bin';
import { isRecord, parseJsonc } from '#src/source/parse-jsonc';
import { prettierPackages, type PrettierFacts } from './prettier-profile';

export const OXLINT_PACKAGE = 'oxlint';
const TSGOLINT_PACKAGE = 'oxlint-tsgolint';

// A tool the app installs for its own lint and format scripts, in the very version sheriff checks with.
export type ToolRequirement = { name: string; version: string };

// The version of sheriff's own copy: what the check runs is what the app gets.
export function sheriffVersion(name: string): string {
  const manifest = parseJsonc(readFileSync(join(packageDir(name), MANIFEST_FILE), 'utf8'));
  const version = isRecord(manifest) ? manifest['version'] : undefined;
  if (typeof version !== 'string') throw new Error(`${name} sürümü okunamadı`);
  return version;
}

// Lint needs oxlint and its type-aware engine; format needs Prettier and the plugins the profile names (Astro is loaded by its parser too).
export function toolRequirements(facts: PrettierFacts): ToolRequirement[] {
  const names = [OXLINT_PACKAGE, TSGOLINT_PACKAGE, PRETTIER_PACKAGE, ...prettierPackages(facts)];
  return [...new Set(names)].map((name) => ({ name, version: sheriffVersion(name) }));
}
