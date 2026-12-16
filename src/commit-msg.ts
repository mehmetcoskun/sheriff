import { readFile } from 'node:fs/promises';
import { commitFindings, LEADING_BLANK_LINES } from './steps/commit-rules';
import type { Finding } from './types';

// `git commit -v` puts the diff below this line; git drops it, so the check does too.
const SCISSORS = /^# -+ >8 -+$/m;
const COMMENT_LINE = /^#/;

// The message as git will store it: comment lines, the verbose diff and blank lines around it removed, leading spaces kept.
export function storedMessage(raw: string): string {
  const [beforeScissors = ''] = raw.split(SCISSORS);
  return beforeScissors
    .split('\n')
    .filter((line) => !COMMENT_LINE.test(line))
    .join('\n')
    .replace(LEADING_BLANK_LINES, '')
    .trimEnd();
}

export function messageFindings(message: string): Finding[] {
  return commitFindings([{ hash: 'commit mesajı', message }]);
}

// The commit-msg hook calls this before the commit exists, with the same rules the commits step applies afterwards.
export async function checkCommitMessage(file: string): Promise<Finding[]> {
  return messageFindings(storedMessage(await readFile(file, 'utf8')));
}
