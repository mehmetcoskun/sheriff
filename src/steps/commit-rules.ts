import { isEnglishProse } from '#src/source/language';
import type { Finding } from '#src/types';

const COMMIT_PREFIX = /^\[(FEAT|UPDATE|FIX)\]: \S/;
const PREFIX_TAG = /^\[\w+\]:\s*/;
// Git drops blank lines before the subject but keeps spaces at its start, so those must fail the prefix rule.
export const LEADING_BLANK_LINES = /^(\s*\n)+/;
// Trailers and tool footers open their line; prose that only mentions them, like "generated with codegen", is fine.
const ATTRIBUTION_LINES = [/^\s*co-authored-by:/i, /^\s*claude-session:/i, /^[^\p{L}]*generated with (\[claude code\]|claude\b)/iu];

export type CommitRecord = { hash: string; message: string };

function subjectFindings(hash: string, subject: string): Finding[] {
  if (!COMMIT_PREFIX.test(subject)) return [{ file: hash, text: `commit başlığı [FEAT]/[UPDATE]/[FIX]: ile başlamalı: ${subject}` }];
  if (isEnglishProse(subject.replace(PREFIX_TAG, ''))) return [{ file: hash, text: `commit başlığı Türkçe olmalı: ${subject}` }];
  return [];
}

function attributionFindings(hash: string, lines: string[]): Finding[] {
  return lines
    .filter((line) => ATTRIBUTION_LINES.some((pattern) => pattern.test(line)))
    .map((line) => ({ file: hash, text: `commit mesajında yasak satır: ${line.trim()}` }));
}

// Every problem of a commit is reported, so one fix round is enough.
export function commitFindings(commits: CommitRecord[]): Finding[] {
  return commits.flatMap(({ hash, message }) => {
    const [subject = '', ...lines] = message.replace(LEADING_BLANK_LINES, '').trimEnd().split('\n');
    return [...subjectFindings(hash, subject), ...attributionFindings(hash, [subject, ...lines])];
  });
}
