import { join } from 'node:path';
import { ASTRO_FILE } from '#src/source/astro-source';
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
// Prettier's own suppression in the file kinds it formats besides code, as each kind writes a comment; Prettier reads it only where a comment starts a line.
const SUPPRESSION_BY_KIND: [RegExp, RegExp][] = [
  [/\.(css|scss|less)$/, /^\s*(\/\*|\/\/)\s*prettier-ignore/],
  [/\.(html|md|mdx)$/, /^\s*(<!--|\{\/\*)\s*prettier-ignore/],
  [/\.(ya?ml|graphql|gql)$/, /^\s*#\s*prettier-ignore/],
  [/\.(json|jsonc|json5)$/, /^\s*(\/\/|\/\*)\s*prettier-ignore/],
];
// An Astro file's own comments are read as code and template; its style blocks only here.
const ASTRO_STYLE_SUPPRESSION = /^\s*(\/\*|\/\/)\s*prettier-ignore/;
const FENCE = /^\s*(```|~~~)/;
const STYLE_OPEN = /<style[\s>]/;
const STYLE_CLOSE = /<\/style>/;

// Hand-written declaration files, which the shared file list leaves out with all generated code.
export async function declarationCommentFindings(app: App, inventory: string[]): Promise<Finding[]> {
  const ignores = app.ignore.filter((pattern) => pattern !== ALL_DECLARATIONS);
  const listed = new Set(inventory);
  const files = (await gitFiles(app.dir)).filter(
    (path) =>
      DECLARATION_FILE.test(path) &&
      !listed.has(path) &&
      !GENERATED_DECLARATION.test(path) &&
      !path.split('/').includes(NODE_MODULES) &&
      !app.nestedApps.some((folder) => path.startsWith(`${folder}/`)) &&
      !isIgnoredPath(path, ignores),
  );
  const sources = await Promise.all(files.map((path) => parseSource(app, path)));
  return sources.flatMap(commentFindings);
}

// Which lines can hold a suppression: in Markdown not those inside a fenced code example, in Astro only those inside a style block.
function readableLines(path: string, lines: string[]): boolean[] {
  const isMarkdown = /\.mdx?$/.test(path);
  const isAstro = ASTRO_FILE.test(path);
  let isInside = false;
  return lines.map((line) => {
    if (isMarkdown && FENCE.test(line)) isInside = !isInside;
    else if (isMarkdown) return !isInside;
    if (!isAstro) return false;
    if (STYLE_OPEN.test(line)) isInside = true;
    const isStyle = isInside;
    if (STYLE_CLOSE.test(line)) isInside = false;
    return isStyle;
  });
}

function suppressionOf(path: string): RegExp | null {
  if (ASTRO_FILE.test(path)) return ASTRO_STYLE_SUPPRESSION;
  return SUPPRESSION_BY_KIND.find(([kind]) => kind.test(path))?.[1] ?? null;
}

// The suppression ban holds in every file the format step checks, not only in code.
export async function formatSuppressionFindings(app: App, inventory: string[]): Promise<Finding[]> {
  const files = inventory.filter((path) => suppressionOf(path) !== null);
  const texts = await Promise.all(files.map(async (path) => ({ path, lines: (await readText(join(app.dir, path))).split('\n') })));
  return texts.flatMap(({ path, lines }) => {
    const pattern = suppressionOf(path);
    const isMarkdownOrAstro = /\.(mdx?|astro)$/.test(path);
    const readable = isMarkdownOrAstro ? readableLines(path, lines) : lines.map(() => true);
    return lines.flatMap((line, index) => (readable[index] && pattern?.test(line) ? [{ file: path, line: index + 1, text: SUPPRESSION_TEXT }] : []));
  });
}
