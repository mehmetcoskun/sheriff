import type { Comment } from 'oxc-parser';
import { isTurkishProse } from '#src/source/language';
import type { ParsedSource } from '#src/source/parse-source';
import type { Finding } from '#src/types';

// Suppressions hide what the check exists to see; tools read them only at a comment's start, so a mention is not one; tsc reads `/// @ts-ignore` too.
const SUPPRESSION =
  /^\/?[\s*]*((?:oxlint|eslint)-disable(?:-next-line|-line)?|prettier-ignore(?:-start|-end)?|jscpd:ignore(?:-start|-end)?|@ts-(?:ignore|nocheck|expect-error))(?![\w-])/;
const ONLY_SPACE = /^\s*$/;
// `/// <reference … />` and the AMD directives are compiler instructions, not prose; they join no paragraph and have no language.
const DIRECTIVE = /^\/\s*<(reference|amd-module|amd-dependency)\b/;
export const SUPPRESSION_TEXT = 'bastırma yorumu yasak; kodu kurala uydur';

// Line comments with only whitespace between them read as one comment, so a paragraph of // lines is still multi-line.
function commentGroups(source: ParsedSource): Comment[][] {
  const groups: Comment[][] = [];
  for (const comment of source.comments) {
    if (comment.type === 'Line' && DIRECTIVE.test(comment.value)) continue;
    const group = groups.at(-1);
    const previous = group?.at(-1);
    const isJoined = previous?.type === 'Line' && comment.type === 'Line' && ONLY_SPACE.test(source.text.slice(previous.end, comment.start));
    if (group && isJoined) group.push(comment);
    else groups.push([comment]);
  }
  return groups;
}

function isMultiLine(group: Comment[]): boolean {
  const [first] = group;
  return group.length > 1 || (first?.type === 'Block' && first.value.includes('\n'));
}

function groupFindings(source: ParsedSource, group: Comment[]): Finding[] {
  const position = source.at(group[0]?.start ?? 0);
  const text = group.map((comment) => comment.value).join('\n');
  const findings: Finding[] = [];
  if (group.some((comment) => SUPPRESSION.test(comment.value))) findings.push({ file: source.path, ...position, text: SUPPRESSION_TEXT });
  if (isMultiLine(group)) findings.push({ file: source.path, ...position, text: 'çok satırlı yorum yerine kısa tek satır yazılmalı' });
  if (isTurkishProse(text)) findings.push({ file: source.path, ...position, text: 'yorum İngilizce olmalı' });
  return findings;
}

export function commentFindings(source: ParsedSource): Finding[] {
  return commentGroups(source).flatMap((group) => groupFindings(source, group));
}
