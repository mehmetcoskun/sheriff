import { commentFindings } from '#src/steps/structure/comments';
import { describe, expect, it } from 'vitest';
import { parse } from './fixture';

describe('commentFindings', () => {
  it('does not treat a comment opener inside a string as a comment', () => {
    const source = parse('src/glob.ts', ["export const pattern = 'src/*';", "export const other = '/* ve bu için */';"]);
    expect(commentFindings(source)).toEqual([]);
  });

  it('fails a multi-line block comment', () => {
    const source = parse('src/a.ts', ['/*', ' * Explains things.', ' */', 'export const a = 1;']);
    expect(commentFindings(source)).toEqual([{ file: 'src/a.ts', line: 1, text: 'çok satırlı yorum yerine kısa tek satır yazılmalı' }]);
  });

  it('fails a multi-line JSX comment', () => {
    const source = parse('src/view.tsx', ['export const View = () => (', '  <div>', '    {/* first line', '        second line */}', '  </div>', ');']);
    expect(commentFindings(source)).toEqual([{ file: 'src/view.tsx', line: 3, text: 'çok satırlı yorum yerine kısa tek satır yazılmalı' }]);
  });

  it('fails a Turkish sentence comment', () => {
    const source = parse('src/a.ts', ['// Bu değer sepet için hesaplanır', 'export const a = 1;']);
    expect(commentFindings(source)).toEqual([{ file: 'src/a.ts', line: 1, text: 'yorum İngilizce olmalı' }]);
  });

  it('passes an English comment that quotes Turkish screen text', () => {
    const source = parse('src/a.ts', ["// The button reads 'bu ve şu için' so the cashier knows it's final", 'export const a = 1;']);
    expect(commentFindings(source)).toEqual([]);
  });

  it('passes a single-line block comment in English', () => {
    const source = parse('src/a.ts', ['/* Keeps the cache warm. */', 'export const a = 1;']);
    expect(commentFindings(source)).toEqual([]);
  });
});
