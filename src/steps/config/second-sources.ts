import { existsSync } from 'node:fs';
import { join } from 'node:path';
import { PRETTIER_CONFIG } from '#src/profile/app-profile';
import { DIRECTORY, EXCLUDE_STANDARD, IGNORED, LS_FILES, OTHERS } from '#src/source/git-args';
import { GIT, MANIFEST_FILE, NODE_MODULES, NUL, OXLINT_CONFIG } from '#src/source/known-names';
import { gitFiles } from '#src/source/project-files';
import { readJsonObject } from '#src/source/read-json';
import { runCommand } from '#src/source/run-command';
import type { App, Finding } from '#src/types';

// The file names Prettier and oxlint read a setting from, as each tool lists them; a copy such as `.prettierrc.json.backup` is read by neither.
const PRETTIER_SOURCE = /^(\.prettierrc(\.(json|json5|ya?ml|toml|[cm]?[jt]s))?|prettier\.config\.[cm]?[jt]s)$/;
const OXLINT_SOURCE = /^(\.oxlintrc\.jsonc?|oxlint\.config\.[cm]?[jt]s)$/;
// The local oxlint skips what these list, so the app's own lint would pass a file sheriff fails.
const LINT_IGNORE = /^\.(eslint|oxlint)ignore$/;
const OWN_FILES = new Set([PRETTIER_CONFIG, OXLINT_CONFIG]);

function isSettingSource(name: string): boolean {
  return PRETTIER_SOURCE.test(name) || OXLINT_SOURCE.test(name) || LINT_IGNORE.test(name);
}

// The files the app's own tools read: git's list, plus a file git ignores one by one in a folder it does not, since the tools skip ignored folders but such a setting still steers them; a tracked file already deleted steers nothing.
async function settingCandidates(app: App): Promise<string[]> {
  const { stdout } = await runCommand([GIT, LS_FILES, '-z', OTHERS, IGNORED, EXCLUDE_STANDARD, DIRECTORY, '--', '.'], app.dir);
  const ignored = stdout.split(NUL).filter((path) => path !== '' && !path.endsWith('/'));
  return [...(await gitFiles(app.dir)), ...ignored].filter(
    (path) => !path.split('/').includes(NODE_MODULES) && !app.nestedApps.some((folder) => path.startsWith(`${folder}/`)) && existsSync(join(app.dir, path)),
  );
}

// Every place the app's own Prettier or oxlint would read a setting from beside the two generated files; sync refuses to write over the same list.
export async function secondSources(app: App): Promise<string[]> {
  const files = await settingCandidates(app);
  const named = files.filter((path) => isSettingSource(path.split('/').at(-1) ?? '') && !OWN_FILES.has(path));
  const manifests = files.filter((path) => path.split('/').at(-1) === MANIFEST_FILE);
  const withPrettier = await Promise.all(
    manifests.map(async (path) => ((await readJsonObject(join(app.dir, path)))?.['prettier'] === undefined ? [] : [`${path}#prettier`])),
  );
  return [...named.sort(), ...withPrettier.flat().sort()];
}

export async function secondSourceFindings(app: App): Promise<Finding[]> {
  return (await secondSources(app)).map((file) => ({ file, text: `ikinci ayar kaynağı: ${file}; ayar yalnız ${PRETTIER_CONFIG} ve ${OXLINT_CONFIG}'de` }));
}
