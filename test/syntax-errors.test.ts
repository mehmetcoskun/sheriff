import { describe, expect, it } from 'vitest';
import { parseSource } from '#src/source/parse-source';
import { syntaxErrorFindings } from '#src/steps/structure/syntax-errors';
import { makeApp, makeProject, parse } from './fixture';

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

  it('reads JSX in a .js file of a React, React Native or Expo app, as its toolchain does (review 14)', async () => {
    const screen = "import { View } from 'react-native';\n\nexport default function Screen() {\n  return <View />;\n}\n";
    const dir = await makeProject({ 'src/screen.js': screen });
    for (const dependency of ['expo', 'react-native', 'react'])
      expect(syntaxErrorFindings(await parseSource(makeApp(dir, { dependencies: [dependency] }), 'src/screen.js'))).toEqual([]);
    expect(syntaxErrorFindings(await parseSource(makeApp(dir), 'src/screen.js'))).toHaveLength(1);
  });
});
