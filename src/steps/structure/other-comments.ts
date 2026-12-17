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
// Prettier's own suppression as each kind writes a comment. In CSS and in style or script blocks a comment may follow code on the line, so strings are taken out first; in markup and YAML a comment starts the line.
const CODE_SUPPRESSION = /(\/\*|\/\/)\s*prettier-ignore/;
const MARKUP_SUPPRESSION = /^\s*(<!--|\{\/\*)\s*prettier-ignore/;
const HASH_SUPPRESSION = /^\s*#\s*prettier-ignore/;
const QUOTED = /(["'])(?:\\.|(?!\1).)*\1/g;
const CSS_FILE = /\.(css|scss|less|json|jsonc|json5)$/;
const HASH_FILE = /\.(ya?ml|graphql|gql)$/;
const MARKDOWN_FILE = /\.mdx?$/;
const HTML_FILE = /\.html$/;
// A CommonMark fence: up to three spaces, then three or more of one character; it closes only with the same character, at least as long, and nothing after it.
const FENCE = /^ {0,3}(`{3,}|~{3,})(.*)$/;
const BLOCK_OPEN = /<(style|script)[\s>]/;
// An Astro script is read as code with the rest of the component; only its style is left to this reading.
const STYLE_OPEN = /<(style)[\s>]/;

type LineRule = RegExp | null;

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

function markdownRules(lines: string[]): LineRule[] {
  let fence: string | null = null;
  return lines.map((line) => {
    const match = FENCE.exec(line);
    if (fence === null && match) fence = match[1] ?? null;
    else if (fence !== null && match?.[1]?.startsWith(fence) && match[1][0] === fence[0] && !match[2]?.trim()) fence = null;
    else return fence === null ? MARKUP_SUPPRESSION : null;
    return null;
  });
}

// Inside a style or script block the comment is CSS or JS; outside, in HTML, it is markup, and in Astro the template's comments are read as code elsewhere.
function blockRules(lines: string[], opener: RegExp, outside: LineRule): LineRule[] {
  let block: string | null = null;
  return lines.map((line) => {
    block ??= opener.exec(line)?.[1] ?? null;
    const rule = block === null ? outside : CODE_SUPPRESSION;
    if (block !== null && line.includes(`</${block}>`)) block = null;
    return rule;
  });
}

function lineRules(path: string, lines: string[]): LineRule[] {
  if (MARKDOWN_FILE.test(path)) return markdownRules(lines);
  if (HTML_FILE.test(path)) return blockRules(lines, BLOCK_OPEN, MARKUP_SUPPRESSION);
  if (ASTRO_FILE.test(path)) return blockRules(lines, STYLE_OPEN, null);
  if (CSS_FILE.test(path)) return lines.map(() => CODE_SUPPRESSION);
  return lines.map(() => (HASH_FILE.test(path) ? HASH_SUPPRESSION : null));
}

const isSuppression = (line: string, rule: LineRule): boolean => rule !== null && rule.test(rule === CODE_SUPPRESSION ? line.replaceAll(QUOTED, '""') : line);

// The suppression ban holds in every file the format step checks, not only in code.
export async function formatSuppressionFindings(app: App, inventory: string[]): Promise<Finding[]> {
  const files = inventory.filter((path) => [CSS_FILE, HASH_FILE, MARKDOWN_FILE, HTML_FILE, ASTRO_FILE].some((kind) => kind.test(path)));
  const texts = await Promise.all(files.map(async (path) => ({ path, lines: (await readText(join(app.dir, path))).split('\n') })));
  return texts.flatMap(({ path, lines }) => {
    const rules = lineRules(path, lines);
    return lines.flatMap((line, index) => (isSuppression(line, rules[index] ?? null) ? [{ file: path, line: index + 1, text: SUPPRESSION_TEXT }] : []));
  });
}
