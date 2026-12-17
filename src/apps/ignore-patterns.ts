import { isAnchoredPattern, isIgnoredPath } from '#src/source/ignore-match';
import { PROJECT_CONFIG_FILE } from '#src/source/known-names';
import { gitFiles } from '#src/source/project-files';
import type { App, Finding } from '#src/types';
import { ROOT_FOLDER } from './app-folders';
import { GENERATED_IGNORE } from './project-config';

export type AppFolder = { folder: string; app: App };
type AppPaths = { folder: string; paths: string[] };

// Each app's files as git lists them, read once for every check of the patterns; none are read when there is no pattern.
export async function appPaths(apps: AppFolder[], patterns: string[]): Promise<AppPaths[]> {
  if (patterns.length === 0) return [];
  return Promise.all(apps.map(async ({ folder, app }) => ({ folder, paths: await gitFiles(app.dir) })));
}

// sheriff.json sits at the root, so `web/src/legacy/**` is read as written from there when it names the app's own folder; what is left stays tied to that folder (`web/gen` is the app's `/gen`, not every `gen`).
function forApp(folder: string, pattern: string): string {
  const prefix = `${folder}/`;
  if (folder === ROOT_FOLDER || !pattern.startsWith(prefix)) return pattern;
  const rest = pattern.slice(prefix.length);
  return isAnchoredPattern(rest) ? rest : `/${rest}`;
}

export function appIgnore(folder: string, patterns: string[]): string[] {
  return [...GENERATED_IGNORE, ...patterns.map((pattern) => forApp(folder, pattern))];
}

// Prettier reads .prettierignore without regard to letter case, oxlint and sheriff with it: a pattern that meets a file only in another case splits them.
export function caseOnlyIgnores(files: AppPaths[], patterns: string[]): Finding[] {
  return patterns.flatMap((pattern) =>
    files.flatMap(({ folder, paths }) => {
      const own = forApp(folder, pattern);
      const path = paths.find((candidate) => !isIgnoredPath(candidate, [own]) && isIgnoredPath(candidate.toLowerCase(), [own.toLowerCase()]));
      return path === undefined
        ? []
        : [
            {
              file: PROJECT_CONFIG_FILE,
              text: `ignore deseni dosyaya yalnız büyük-küçük harf farkıyla uyuyor: ${pattern} (${folder === ROOT_FOLDER ? path : `${folder}/${path}`}); Prettier harfe bakmaz, oxlint ve sheriff bakar, desen dosyanın yazımıyla yazılmalı`,
            },
          ];
    }),
  );
}

// R11.5: a pattern that leaves out nothing is likely a typo or a wrong base; it breaks no rule, so it is a note, said out loud all the same.
export function unmatchedIgnores(files: AppPaths[], patterns: string[]): Finding[] {
  return patterns
    .filter((pattern) => !files.some(({ folder, paths }) => paths.some((path) => isIgnoredPath(path, [forApp(folder, pattern)]))))
    .map((pattern) => ({ file: PROJECT_CONFIG_FILE, text: `ignore deseni hiçbir dosyaya uymuyor: ${pattern} (uygulama klasörüne ya da köke göre yazılır)` }));
}
