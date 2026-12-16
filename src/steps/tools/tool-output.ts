import type { Finding } from '#src/types';

const MAX_TAIL_LINES = 30;

export function tail(output: string): Finding[] {
  return output
    .trim()
    .split('\n')
    .slice(-MAX_TAIL_LINES)
    .map((text) => ({ file: '', text }));
}

export function matches(output: string, pattern: RegExp, toFinding: (match: RegExpMatchArray) => Finding): Finding[] {
  return output.split('\n').flatMap((line) => {
    const match = line.match(pattern);
    return match ? [toFinding(match)] : [];
  });
}

export function located(match: RegExpMatchArray): Finding {
  return { file: match[1] ?? '', line: Number(match[2]), text: match[3] ?? '' };
}
