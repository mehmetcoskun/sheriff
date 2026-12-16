import { describe, expect, it } from 'vitest';
import { syntaxErrorFindings } from '#src/steps/structure/syntax-errors';
import { parse } from './fixture';

const found = (lines: string[]): string[] =>
  syntaxErrorFindings(parse('src/a.ts', lines)).map((finding) => `${String(finding.line)}:${String(finding.column)} ${finding.text}`);

describe('syntax errors (2.18)', () => {
  it('fails each error the parser recovered from, at the line and column it points to', () => {
    expect(found(['export const a = 1;', 'export const b = ;'])).toEqual(['2:18 sözdizimi hatası: Unexpected token']);
  });

  it('passes valid code, TypeScript and JSX included', () => {
    expect(found(['export const a = <T,>(value: T): T => value;'])).toEqual([]);
    expect(syntaxErrorFindings(parse('src/a.tsx', ['export const A = () => <div className="x">{1}</div>;']))).toEqual([]);
  });

  it('reports an unclosed block at the end of the file', () => {
    expect(found(['export function f() {', '  return 1;'])).toHaveLength(1);
  });
});
