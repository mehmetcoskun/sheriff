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
const EARLY_RETURN = /return/i;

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

// The frontmatter between its real fences, found in the text: the compiler gives a file without one an empty node, and its range may start before a blank line or a byte order mark.
function frontmatterRange(text: string, node: { [key: string]: JsonValue }): Range | null {
  const { start, end } = rangeOf(node);
  if (end <= start) return null;
  const open = text.indexOf(FENCE, start);
  const close = text.lastIndexOf(FENCE, end - FENCE.length);
  return open >= 0 && close > open ? { start: open + FENCE.length, end: close } : null;
}

// The blocks that hold code: a frontmatter between its fences, and a script element between its tags; a JSON script holds no code.
function codeRanges(text: string, node: JsonValue, ranges: Range[] = []): Range[] {
  if (Array.isArray(node)) node.forEach((child) => codeRanges(text, child, ranges));
  if (!isRecord(node)) return ranges;
  const children = Array.isArray(node['children']) ? node['children'] : [];
  const opening = node['openingElement'];
  const closing = node['closingElement'];
  const frontmatter = node['type'] === FRONTMATTER ? frontmatterRange(text, node) : null;
  if (frontmatter) ranges.push(frontmatter);
  else if (children.some((child) => isRecord(child) && child['type'] === SCRIPT) && isRecord(opening) && isRecord(closing)) {
    ranges.push({ start: rangeOf(opening).end, end: rangeOf(closing).start });
  }
  for (const value of Object.values(node)) if (typeof value === 'object') codeRanges(text, value, ranges);
  return ranges;
}

function htmlComments(node: JsonValue, comments: Comment[] = []): Comment[] {
  if (Array.isArray(node)) node.forEach((child) => htmlComments(child, comments));
  if (!isRecord(node)) return comments;
  if (node['type'] === TEMPLATE_COMMENT) comments.push({ type: 'Block', value: typeof node['value'] === 'string' ? node['value'] : '', ...rangeOf(node) });
  for (const value of Object.values(node)) if (typeof value === 'object') htmlComments(value, comments);
  return comments;
}

function isComment(value: JsonValue): value is { [key: string]: JsonValue } {
  return isRecord(value) && (value['type'] === 'Line' || value['type'] === 'Block') && typeof value['value'] === 'string';
}

// Every comment once: the compiler's own list holds the frontmatter, scripts and template expressions, the HTML comments are nodes of their own.
function allComments(root: JsonValue): Comment[] {
  const listed = isRecord(root) && Array.isArray(root['comments']) ? root['comments'].filter(isComment) : [];
  const code = listed.map((comment): Comment => ({
    type: comment['type'] === 'Line' ? 'Line' : 'Block',
    value: typeof comment['value'] === 'string' ? comment['value'] : '',
    ...rangeOf(comment),
  }));
  return [...code, ...htmlComments(root)].sort((first, second) => first.start - second.start);
}

// Everything outside the block becomes blank, keeping line breaks, so offsets, lines and columns stay those of the .astro file.
function masked(text: string, range: Range): string {
  const blank = (part: string): string => part.replace(ANY_BUT_NEWLINE, BLANK);
  return `${blank(text.slice(0, range.start))}${text.slice(range.start, range.end)}${blank(text.slice(range.end))}`;
}

// Astro code is TypeScript; the frontmatter may also return early, which a module refuses. Comments are read from the compiler's one list, never per block.
function blockSource(path: string, text: string, range: Range): ParsedSource {
  const source = parseText(path, masked(text, range), undefined, 'ts');
  return { ...source, comments: [], errors: source.errors.filter((error) => !EARLY_RETURN.test(error.message)) };
}

function parseAstro(path: string, text: string): AstroSource {
  const { ast, diagnostics } = parse(text);
  const root: JsonValue = ast;
  const template = parseText(path, masked(text, { start: 0, end: 0 }), undefined, 'ts');
  const blocks = codeRanges(text, root).map((range) => blockSource(path, text, range));
  const compiler = diagnostics
    .filter((diagnostic) => diagnostic.severity === ERROR_SEVERITY)
    .map((diagnostic) => ({ offset: diagnostic.labels[0]?.start ?? 0, message: diagnostic.text }));
  // A block the compiler read but oxc cannot means the two disagree about where it lies; that is said, never dropped.
  const blockErrors =
    compiler.length > 0
      ? []
      : blocks.flatMap((block) => block.errors.map((error) => ({ offset: error.offset, message: `blok okunamıyor (${error.message})` })));
  return { blocks, template: { ...template, text, comments: allComments(root) }, errors: [...compiler, ...blockErrors] };
}

export async function readAstro(dir: string, path: string): Promise<AstroSource> {
  return parseAstro(path, await readText(join(dir, path)));
}
