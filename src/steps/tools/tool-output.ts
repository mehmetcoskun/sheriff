import type { Finding } from '#src/types';

const MAX_TAIL_LINES = 30;
// A minified bundle or a JSON blob in the log is one huge line; its start says enough.
const MAX_LINE_LENGTH = 300;
export const TOOL_ERROR = 'araç hatası: ';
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
export function toolError(text: string, file = ''): Finding {
  return { file, text: `${TOOL_ERROR}${text}`, isToolError: true };
}

export function tail(output: string, tool = ''): Finding[] {
  const lines = output
    .trim()
    .split('\n')
    .slice(-MAX_TAIL_LINES)
    .map((line) => (line.length > MAX_LINE_LENGTH ? `${line.slice(0, MAX_LINE_LENGTH)}…` : line));
  return [toolError(`${tool ? `${tool}: ` : ''}${lines.join('\n')}`)];
}

export function matches(output: string, pattern: RegExp, toFinding: (match: RegExpMatchArray) => Finding): Finding[] {
  return output.split('\n').flatMap((line) => {
    const match = line.match(pattern);
    return match ? [toFinding(match)] : [];
  });
}

// R3.2: a tool that failed is one finding however many runs it failed in; every other finding is a diagnostic of its own and counts.
export function oneToolError(findings: Finding[]): Finding[] {
  const first = findings.find((finding) => finding.isToolError);
  return findings.filter((finding) => !finding.isToolError || finding === first);
}
