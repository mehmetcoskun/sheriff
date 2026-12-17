import { join } from 'node:path';
import { isIgnoredPath } from '#src/source/ignore-match';
import { DECLARATION_FILE, NODE_MODULES } from '#src/source/known-names';
import { parseSource } from '#src/source/parse-source';
import { gitFiles } from '#src/source/project-files';
import { readText } from '#src/source/read-text';
import type { App, Finding } from '#src/types';
import { commentFindings, SUPPRESSION_TEXT } from './comments';

// Declaration files tools write for themselves; any other .d.ts is written by hand and its comments follow the rules.
const GENERATED_DECLARATION = /(^|\/)(next-env|expo-env|nativewind-env|worker-configuration)\.d\.ts$|\.gen\.d\.ts$/;
const ALL_DECLARATIONS = '**/*.d.ts';
// Prettier's own suppression in the file kinds it formats besides code: CSS block comments, HTML and Markdown comments, YAML line comments.
const STYLED_FILE = /\.(css|scss|less|html|md|mdx|ya?ml)$/;
const FORMAT_SUPPRESSION = /(\/\*|<!--|^\s*#|\/\/)\s*prettier-ignore/;

// Hand-written declaration files, which the shared file list leaves out with all generated code.
export async function declarationCommentFindings(app: App): Promise<Finding[]> {
  const ignores = app.ignore.filter((pattern) => pattern !== ALL_DECLARATIONS);
  const files = (await gitFiles(app.dir)).filter(
    (path) =>
      DECLARATION_FILE.test(path) &&
      !GENERATED_DECLARATION.test(path) &&
      !path.split('/').includes(NODE_MODULES) &&
      !app.nestedApps.some((folder) => path.startsWith(`${folder}/`)) &&
      !isIgnoredPath(path, ignores),
  );
  const sources = await Promise.all(files.map((path) => parseSource(app, path)));
  return sources.flatMap(commentFindings);
}

// The suppression ban holds in every file the format step checks, not only in code.
export async function formatSuppressionFindings(app: App, inventory: string[]): Promise<Finding[]> {
  const files = inventory.filter((path) => STYLED_FILE.test(path));
  const texts = await Promise.all(files.map(async (path) => ({ path, lines: (await readText(join(app.dir, path))).split('\n') })));
  return texts.flatMap(({ path, lines }) =>
    lines.flatMap((line, index) => (FORMAT_SUPPRESSION.test(line) ? [{ file: path, line: index + 1, text: SUPPRESSION_TEXT }] : [])),
  );
}
