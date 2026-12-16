import { NUL } from '#src/source/known-names';
import { runCommand } from '#src/source/run-command';
import { unpushedRange } from '#src/source/unpushed-range';
import type { Finding, Step } from '#src/types';

const COMMIT_PREFIX = /^\[(FEAT|UPDATE|FIX)\]: \S/;
const ATTRIBUTION = /co-authored-by|claude-session|generated with/i;
const PRIVATE_NOTES = /(^|\/)(CLAUDE\.md|AGENTS\.md|roadmap\.md)$/i;
const RECORD_SEPARATOR = '\u001e';
const FIELD_SEPARATOR = '\u001f';

export type CommitRecord = { hash: string; subject: string; body: string };

export function commitFindings(commits: CommitRecord[]): Finding[] {
  return commits.flatMap(({ hash, subject, body }): Finding[] => {
    if (!COMMIT_PREFIX.test(subject)) return [{ file: hash, text: `commit başlığı [FEAT]/[UPDATE]/[FIX]: ile başlamalı: ${subject}` }];
    if (ATTRIBUTION.test(body)) return [{ file: hash, text: 'commit mesajında co-author ya da üretici notu var' }];
    return [];
  });
}

function parseCommits(output: string): CommitRecord[] {
  return output
    .split(RECORD_SEPARATOR)
    .map((record) => record.trim())
    .filter(Boolean)
    .map((record) => {
      const [hash = '', subject = '', body = ''] = record.split(FIELD_SEPARATOR);
      return { hash, subject, body };
    });
}

export const commitsStep: Step = {
  key: 'commits',
  title: 'Push edilmemiş commit’ler [FEAT]/[UPDATE]/[FIX] biçiminde, co-author yok',
  run: async (_app, root) => {
    const range = await unpushedRange(root);
    if (range === null) return [];
    if (!Array.isArray(range)) return [{ file: '', text: range.problem }];
    const format = `--format=%h${FIELD_SEPARATOR}%s${FIELD_SEPARATOR}%b${RECORD_SEPARATOR}`;
    const { code, stdout, output } = await runCommand(['git', 'log', format, ...range], root);
    return code === 0 ? commitFindings(parseCommits(stdout)) : [{ file: '', text: `git log çalışmadı: ${output.trim()}` }];
  },
};

export const privateNotesStep: Step = {
  key: 'privateNotes',
  title: 'CLAUDE.md, roadmap ve iç notlar repoda değil',
  run: async (_app, root) => {
    const { code, stdout, output } = await runCommand(['git', 'ls-files', '-z'], root);
    if (code !== 0) return [{ file: '', text: `git deposu değil ya da git çalışmıyor: ${output.trim()}` }];
    return stdout
      .split(NUL)
      .filter((path) => PRIVATE_NOTES.test(path))
      .map((path) => ({ file: path, text: 'iç not repoya girmez (.git/info/exclude)' }));
  },
};
