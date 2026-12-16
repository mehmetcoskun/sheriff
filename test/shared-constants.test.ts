import { describe, expect, it } from 'vitest';
import { sharedConstantFindings } from '#src/steps/structure/shared-constants';
import { parse } from './fixture';

const run = (files: Record<string, string[]>): string[] =>
  sharedConstantFindings(Object.entries(files).map(([path, lines]) => parse(path, lines))).map(
    (finding) => `${finding.file}:${String(finding.line)} ${finding.text}`,
  );

describe('shared constants (R3.12)', () => {
  it('fails an UPPER_SNAKE constant two files define with the same value, at the test when one is a test', () => {
    const files = {
      'src/b.ts': ['export const ICON_SIZE = 18;'],
      'src/a.ts': ['const ICON_SIZE = 18;'],
      'src/a.test.ts': ["const TODAY = '2026-12-10';", 'const ICON_SIZE =  18;'],
    };
    expect(run(files)).toEqual([
      'src/b.ts:1 aynı sabit iki dosyada: ICON_SIZE (önce: src/a.ts:1); ortak dosyada durmalı',
      'src/a.test.ts:2 aynı sabit iki dosyada: ICON_SIZE (önce: src/a.ts:1); ortak dosyada durmalı',
    ]);
  });

  it('passes a shared name with a different value, a camelCase or let binding, one file defining it twice and a declaration file', () => {
    const files = {
      'src/a.ts': ['const ICON_SIZE = 18;', 'const iconSize = 18;', 'let LIMIT = 1;', 'function f() {', '  const ICON_SIZE = 18;', '  return ICON_SIZE;', '}'],
      'src/b.ts': ['const ICON_SIZE = 20;', 'const iconSize = 18;', 'let LIMIT = 1;'],
      'src/types.d.ts': ['declare const ICON_SIZE = 18;'],
    };
    expect(run(files)).toEqual([]);
  });
});
