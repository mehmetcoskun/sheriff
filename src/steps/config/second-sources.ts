import { readdirSync } from 'node:fs';
import { basename, join } from 'node:path';
import { PRETTIER_CONFIG } from '#src/profile/app-profile';
import { MANIFEST_FILE, OXLINT_CONFIG } from '#src/source/known-names';
import { projectFiles } from '#src/source/project-files';
import type { App, Finding } from '#src/types';
import { readJsonObject } from './read-json';

// Every file Prettier or oxlint would read a setting from; one beside or below the generated file changes what the app's own tools do.
const PRETTIER_SOURCE = /^(\.prettierrc(\..+)?|prettier\.config\.[cm]?[jt]s)$/;
const OXLINT_SOURCE = /^(\.oxlintrc(\.jsonc?)?|oxlint\.config\.[cm]?[jt]s)$/;
// The local oxlint skips what these list, so the app's own lint would pass a file sheriff fails.
const LINT_IGNORE = /^\.(eslint|oxlint)ignore$/;
const OWN_FILES = new Set([PRETTIER_CONFIG, OXLINT_CONFIG]);

function isSettingSource(name: string): boolean {
  return PRETTIER_SOURCE.test(name) || OXLINT_SOURCE.test(name) || LINT_IGNORE.test(name);
}

// The app folder is read as well as git's list, since a setting file git ignores still steers the tools on disk.
export async function secondSourceFindings(app: App): Promise<Finding[]> {
  const top = readdirSync(app.dir).filter((name) => isSettingSource(name) && !OWN_FILES.has(name));
  const nested = (await projectFiles(app)).filter((path) => path.includes('/') && isSettingSource(basename(path)));
  const manifest = await readJsonObject(join(app.dir, MANIFEST_FILE));
  const inManifest = manifest?.['prettier'] === undefined ? [] : [`${MANIFEST_FILE}#prettier`];
  return [...new Set([...top, ...nested, ...inManifest])].map((file) => ({
    file,
    text: `ikinci ayar kaynağı: ${file}; ayar yalnız ${PRETTIER_CONFIG} ve ${OXLINT_CONFIG}'de`,
  }));
}
