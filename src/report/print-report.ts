import type { Finding, Report, StepResult } from '#src/types';

const MAX_SHOWN = 15;
const MARKS = { pass: '✓', fail: '✗', na: '·' };
const TOOL_ERROR_MARK = '⚠';
const FINDING_INDENT = '      ';
// A tool's log runs over many lines; each one stays under its finding, not at the left edge among other apps' lines.
const CONTINUATION_INDENT = `${FINDING_INDENT}  `;

function indented(text: string): string {
  return text.split('\n').join(`\n${CONTINUATION_INDENT}`);
}

function isShown(result: StepResult, isQuiet: boolean): boolean {
  return !isQuiet || result.status === 'fail';
}

function findingLine(item: Finding): string {
  const column = item.line && item.column ? `:${item.column}` : '';
  return `${FINDING_INDENT}${item.file}${item.line ? `:${item.line}` : ''}${column} ${indented(item.text)}`;
}

function stepLines(key: string, result: StepResult, isQuiet: boolean): string[] {
  // A step that does not apply always says why; a broken tool is marked apart from code that breaks a rule.
  const reason = result.status === 'na' ? ` — ${result.reason ?? 'uygulanmıyor'}` : '';
  const mark = result.isToolError ? TOOL_ERROR_MARK : MARKS[result.status];
  const toolError = result.isToolError ? ' — araç hatası' : '';
  const lines = [`  ${mark} ${key}${result.count > 0 ? ` (${result.count})` : ''}${toolError}${reason}`];
  lines.push(...result.items.slice(0, MAX_SHOWN).map(findingLine));
  if (result.count > MAX_SHOWN) lines.push(`      … ${result.count - MAX_SHOWN} tane daha`);
  // Exceptions are listed so they stay visible, but the hook output stays limited to what blocks the commit.
  if (!isQuiet) lines.push(...(result.notes ?? []).map((note) => `${FINDING_INDENT}ℹ ${indented(note.text)}`));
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
