import type { Finding } from '#src/types';

const MAX_TAIL_LINES = 30;
// Long file lists are split so a command line stays well under the system limit.
const FILES_PER_RUN = 200;

export function inChunks(files: string[]): string[][] {
  return Array.from({ length: Math.ceil(files.length / FILES_PER_RUN) }, (_unused, index) => files.slice(index * FILES_PER_RUN, (index + 1) * FILES_PER_RUN));
}

export function unique(findings: Finding[]): Finding[] {
  const seen = new Set<string>();
  return findings.filter((finding) => {
    const key = JSON.stringify(finding);
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  });
}

// A tool that fails without findings is one problem, however many lines it prints; the last lines carry the cause.
export function tail(output: string): Finding[] {
  const lines = output.trim().split('\n').slice(-MAX_TAIL_LINES);
  return [{ file: '', text: `araç hatası: ${lines.join('\n')}` }];
}

export function matches(output: string, pattern: RegExp, toFinding: (match: RegExpMatchArray) => Finding): Finding[] {
  return output.split('\n').flatMap((line) => {
    const match = line.match(pattern);
    return match ? [toFinding(match)] : [];
  });
}

export function located(match: RegExpMatchArray): Finding {
  const [, file = '', line = '', text = ''] = match;
  return { file, line: Number(line), text };
}
