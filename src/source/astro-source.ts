import { join } from 'node:path';
import { parse } from '@astrojs/compiler-rs';
import type { Comment } from 'oxc-parser';
import { isRecord, type JsonValue } from './parse-jsonc';
import { parseText, type ParsedSource } from './parse-source';
import { readText } from './read-text';

export const ASTRO_FILE = /\.astro$/;
const FRONTMATTER = 'AstroFrontmatter';
const SCRIPT = 'AstroScript';
const TEMPLATE_COMMENT = 'AstroComment';
const FENCE = '---';
const ANY_BUT_NEWLINE = /[^\n]/g;
const BLANK = ' ';
const ERROR_SEVERITY = 'error';

type Range = { start: number; end: number };

// An Astro file read as sheriff reads code: each frontmatter or script block as its own module, the template's comments, and what the compiler could not read.
export type AstroSource = {
  blocks: ParsedSource[];
  template: ParsedSource;
  errors: { offset: number; message: string }[];
};

function numberOf(value: JsonValue | undefined): number {
  return typeof value === 'number' ? value : 0;
}

function rangeOf(node: { [key: string]: JsonValue }): Range {
  return { start: numberOf(node['start']), end: numberOf(node['end']) };
}

// The blocks that hold code: a frontmatter between its fences, and a script element between its tags; a JSON script holds no code.
function codeRanges(node: JsonValue, ranges: Range[] = []): Range[] {
  if (Array.isArray(node)) node.forEach((child) => codeRanges(child, ranges));
  if (!isRecord(node)) return ranges;
  const children = Array.isArray(node['children']) ? node['children'] : [];
  const opening = node['openingElement'];
  const closing = node['closingElement'];
  if (node['type'] === FRONTMATTER) {
    const range = rangeOf(node);
    ranges.push({ start: range.start + FENCE.length, end: range.end - FENCE.length });
  } else if (children.some((child) => isRecord(child) && child['type'] === SCRIPT) && isRecord(opening) && isRecord(closing)) {
    ranges.push({ start: rangeOf(opening).end, end: rangeOf(closing).start });
  }
  for (const value of Object.values(node)) if (typeof value === 'object') codeRanges(value, ranges);
  return ranges;
}

function templateComments(node: JsonValue, comments: Comment[] = []): Comment[] {
  if (Array.isArray(node)) node.forEach((child) => templateComments(child, comments));
  if (!isRecord(node)) return comments;
  if (node['type'] === TEMPLATE_COMMENT) comments.push({ type: 'Block', value: typeof node['value'] === 'string' ? node['value'] : '', ...rangeOf(node) });
  for (const value of Object.values(node)) if (typeof value === 'object') templateComments(value, comments);
  return comments;
}

// Everything outside the block becomes blank, keeping line breaks, so offsets, lines and columns stay those of the .astro file.
function masked(text: string, range: Range): string {
  const blank = (part: string): string => part.replace(ANY_BUT_NEWLINE, BLANK);
  return `${blank(text.slice(0, range.start))}${text.slice(range.start, range.end)}${blank(text.slice(range.end))}`;
}

// Astro code is TypeScript; the frontmatter may also return early, which a module refuses, so syntax is left to the Astro compiler.
function blockSource(path: string, text: string, range: Range): ParsedSource {
  return { ...parseText(path, masked(text, range), undefined, 'ts'), errors: [] };
}

function parseAstro(path: string, text: string): AstroSource {
  const { ast, diagnostics } = parse(text);
  const root: JsonValue = ast;
  const template = parseText(path, masked(text, { start: 0, end: 0 }), undefined, 'ts');
  return {
    blocks: codeRanges(root).map((range) => blockSource(path, text, range)),
    template: { ...template, text, comments: templateComments(root) },
    errors: diagnostics
      .filter((diagnostic) => diagnostic.severity === ERROR_SEVERITY)
      .map((diagnostic) => ({ offset: diagnostic.labels[0]?.start ?? 0, message: diagnostic.text })),
  };
}

export async function readAstro(dir: string, path: string): Promise<AstroSource> {
  return parseAstro(path, await readText(join(dir, path)));
}
