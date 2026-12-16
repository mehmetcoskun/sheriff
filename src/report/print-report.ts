import type { Finding, Report, StepResult } from '#src/types';

const MAX_SHOWN = 15;
const MARKS = { pass: '✓', fail: '✗', na: '·' };

function isShown(result: StepResult, isQuiet: boolean): boolean {
  return !isQuiet || result.status === 'fail';
}

function findingLine(item: Finding): string {
  const column = item.line && item.column ? `:${item.column}` : '';
  return `      ${item.file}${item.line ? `:${item.line}` : ''}${column} ${item.text}`;
}

function stepLines(key: string, result: StepResult, isQuiet: boolean): string[] {
  const reason = result.reason ? ` — ${result.reason}` : '';
  const lines = [`  ${MARKS[result.status]} ${key}${result.count > 0 ? ` (${result.count})` : ''}${reason}`];
  lines.push(...result.items.slice(0, MAX_SHOWN).map(findingLine));
  if (result.count > MAX_SHOWN) lines.push(`      … ${result.count - MAX_SHOWN} tane daha`);
  // Exceptions are listed so they stay visible, but the hook output stays limited to what blocks the commit.
  if (!isQuiet) lines.push(...(result.notes ?? []).map((note) => `      ℹ ${note.text}`));
  return lines;
}

// Quiet mode is for the pre-commit hook: a green run prints nothing at all.
export function formatReport(report: Report, isQuiet: boolean): string {
  const lines = Object.entries(report.results).flatMap(([project, steps]) => {
    const shown = Object.entries(steps).filter(([, result]) => isShown(result, isQuiet));
    if (shown.length === 0) return [];
    return [`\n${project}`, ...shown.flatMap(([key, result]) => stepLines(key, result, isQuiet))];
  });
  return lines.length > 0 ? `${lines.join('\n')}\n` : '';
}
