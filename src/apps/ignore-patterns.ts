import { isIgnoredPath } from '#src/source/ignore-match';
import { PROJECT_CONFIG_FILE } from '#src/source/known-names';
import { gitFiles } from '#src/source/project-files';
import type { App, Finding } from '#src/types';
import { ROOT_FOLDER } from './app-folders';
import { GENERATED_IGNORE } from './project-config';

export type AppFolder = { folder: string; app: App };

// sheriff.json sits at the root, so `web/src/legacy/**` is read as written from there when it names the app's own folder.
function forApp(folder: string, pattern: string): string {
  const prefix = `${folder}/`;
  return folder !== ROOT_FOLDER && pattern.startsWith(prefix) ? pattern.slice(prefix.length) : pattern;
}

export function appIgnore(folder: string, patterns: string[]): string[] {
  return [...GENERATED_IGNORE, ...patterns.map((pattern) => forApp(folder, pattern))];
}

// R11.5: a pattern that leaves out nothing is likely a typo or a wrong base; it breaks no rule, so it is a note, said out loud all the same.
export async function unmatchedIgnores(apps: AppFolder[], patterns: string[]): Promise<Finding[]> {
  if (patterns.length === 0) return [];
  const files = await Promise.all(apps.map(async ({ folder, app }) => ({ folder, paths: await gitFiles(app.dir) })));
  return patterns
    .filter((pattern) => !files.some(({ folder, paths }) => paths.some((path) => isIgnoredPath(path, [forApp(folder, pattern)]))))
    .map((pattern) => ({ file: PROJECT_CONFIG_FILE, text: `ignore deseni hiçbir dosyaya uymuyor: ${pattern} (uygulama klasörüne ya da köke göre yazılır)` }));
}
