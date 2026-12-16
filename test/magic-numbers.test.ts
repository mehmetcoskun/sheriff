import { describe, expect, it } from 'vitest';
import { magicNumberFindings } from '#src/steps/structure/magic-numbers';
import { parse } from './fixture';

const linesOf = (path: string, lines: string[]): number[] => magicNumberFindings(parse(path, lines)).map((finding) => finding.line ?? 0);

describe('magicNumberFindings', () => {
  it('fails numbers in object values and JSX attributes, negative ones included', () => {
    const lines = ['const options = { timeout: 5000, retries: -3 };', 'export const view = <Box padding={16} />;', 'export const used = options;'];
    expect(magicNumberFindings(parse('src/view.tsx', lines))).toEqual([
      { file: 'src/view.tsx', line: 1, text: 'sihirli sayı 5000; adı olan bir sabite (UPPER_SNAKE) taşınmalı' },
      { file: 'src/view.tsx', line: 1, text: 'sihirli sayı -3; adı olan bir sabite (UPPER_SNAKE) taşınmalı' },
      { file: 'src/view.tsx', line: 2, text: 'sihirli sayı 16; adı olan bir sabite (UPPER_SNAKE) taşınmalı' },
    ]);
  });

  it('allows -1, 0, 1 and 2, and numbers inside a module-level UPPER_SNAKE constant', () => {
    const lines = [
      'export const LIMITS = { max: 50, nested: { min: 10 } };',
      'const RETRY_DELAYS = [{ ms: 250 }];',
      'export const flags = { first: 0, second: 1, third: 2, none: -1, delays: RETRY_DELAYS };',
    ];
    expect(linesOf('src/limits.ts', lines)).toEqual([]);
  });

  it('does not exempt lowercase or function-level constants', () => {
    const lines = ['export const limits = { max: 50 };', 'export function load() {', '  const PAGE = { size: 20 };', '  return PAGE;', '}'];
    expect(linesOf('src/limits.ts', lines)).toEqual([1, 3]);
  });

  it('skips test files, enums and type positions', () => {
    expect(linesOf('src/cart.test.ts', ['export const sample = { total: 120 };'])).toEqual([]);
    expect(
      linesOf('src/types.ts', ['export enum Size { Small = 10 }', 'export type Box = { width: 40 };', 'export const box: { width: 40 } | null = null;']),
    ).toEqual([]);
  });
});
