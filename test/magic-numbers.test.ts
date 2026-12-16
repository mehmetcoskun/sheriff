import { describe, expect, it } from 'vitest';
import { magicNumberFindings } from '#src/steps/structure/magic-numbers';
import { parse } from './fixture';

const linesOf = (path: string, lines: string[]): number[] => magicNumberFindings(parse(path, lines)).map((finding) => finding.line ?? 0);

describe('magicNumberFindings', () => {
  it('fails numbers in object values and JSX attributes, negative ones included', () => {
    const lines = ['const options = { timeout: 5000, retries: -3 };', 'export const view = <Box padding={16} />;', 'export const used = options;'];
    expect(magicNumberFindings(parse('src/view.tsx', lines))).toEqual([
      { file: 'src/view.tsx', line: 1, column: 28, text: 'sihirli sayı 5000; adı olan bir sabite (UPPER_SNAKE) taşınmalı' },
      { file: 'src/view.tsx', line: 1, column: 43, text: 'sihirli sayı -3; adı olan bir sabite (UPPER_SNAKE) taşınmalı' },
      { file: 'src/view.tsx', line: 2, column: 35, text: 'sihirli sayı 16; adı olan bir sabite (UPPER_SNAKE) taşınmalı' },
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

  it('fails what oxlint used to catch: defaults, class fields, array elements, indexes, call arguments and arithmetic', () => {
    const lines = [
      'export function page(size = 10) { return size; }',
      'export class Box { width = 40; }',
      'export const pair = [3, 4];',
      'export const third = pair[3];',
      'setTimeout(() => undefined, 500);',
      'export const half = pair.length * 0.5;',
    ];
    expect(linesOf('src/box.ts', lines)).toEqual([1, 2, 3, 3, 4, 5, 6]);
  });

  it('reads the sign through parentheses and casts, and exempts only the global parseInt radix', () => {
    const lines = ['send(-(2));', 'send(-(3 as number));', 'send(-(-(-1)));', "other.parseInt('7', 700);", "Number.parseInt('7', 16);"];
    const findings = magicNumberFindings(parse('src/send.ts', lines));
    expect(findings.map((finding) => [finding.line, finding.column, finding.text.split(';')[0]])).toEqual([
      [1, 6, 'sihirli sayı -2'],
      [2, 6, 'sihirli sayı -3'],
      [4, 21, 'sihirli sayı 700'],
    ]);
  });

  it('sees through parentheses, casts and satisfies', () => {
    const lines = ['export const delays = { first: (100), second: 200 as const, third: 300 satisfies number };'];
    expect(linesOf('src/delays.ts', lines)).toEqual([1, 1, 1]);
  });

  it('allows a variable initialised with the number, a readonly class field, an enum, the parseInt radix and every type position', () => {
    const lines = [
      'export const timeout = 5000;',
      'export class Box { readonly width = 40; }',
      'export enum Size { Small = 10, Large = -20 }',
      "export const parsed = parseInt('7', 10) + Number.parseInt('8', 16);",
      'export type Shape = { size: 5; pair: [3, 4]; at: (x: 9) => -7 };',
      'export interface Panel { width: 7 }',
      'export const shape = { size: 5 } as unknown as Shape;',
    ];
    expect(linesOf('src/shapes.ts', lines)).toEqual([7]);
  });

  it('skips every kind of test code, helper folders included', () => {
    for (const path of ['src/a.test.ts', 'src/a.spec.tsx', 'test/helper.ts', 'src/__tests__/a.ts', 'test/a.e2e-spec.ts'])
      expect(linesOf(path, ['export const sample = { timeout: 500 };'])).toEqual([]);
  });

  it('names the number as it is written in the file', () => {
    const texts = magicNumberFindings(parse('src/flags.ts', ['export const flag = { base: 0x1f1e6, delay: 10_000, drift: -1.5 };'])).map(
      (finding) => finding.text.split(';')[0],
    );
    expect(texts).toEqual(['sihirli sayı 0x1f1e6', 'sihirli sayı 10_000', 'sihirli sayı -1.5']);
  });
});

describe('magicNumberFindings local parseInt (review 5)', () => {
  it('does not take a local parseInt or Number for the global one', () => {
    const lines = [
      'export function calc(parseInt: (text: string, base: number) => number) { return parseInt(text, 700); }',
      "export function wrap(Number: { parseInt: (text: string, base: number) => number }) { return Number.parseInt('7', 800); }",
      "export function plain(text: string) { return parseInt(text, 16) + Number.parseInt('7', 8); }",
    ];
    expect(magicNumberFindings(parse('src/calc.ts', lines)).map((finding) => finding.text.split(';')[0])).toEqual(['sihirli sayı 700', 'sihirli sayı 800']);
    const moduleLevel = ['const parseInt = (text: string, base: number) => base;', 'export const value = parseInt(text, 900);'];
    expect(magicNumberFindings(parse('src/local.ts', moduleLevel)).map((finding) => finding.text.split(';')[0])).toEqual(['sihirli sayı 900']);
  });
  it('does not take an imported or exported parseInt for the global one', () => {
    const imported = ["import { parseInt } from './other';", 'export const value = parseInt(text, 700);'];
    expect(magicNumberFindings(parse('src/a.ts', imported)).map((finding) => finding.text.split(';')[0])).toEqual(['sihirli sayı 700']);
    const exported = ['export function parseInt(text: string, base: number) { return base; }', 'export const value = parseInt(text, 800);'];
    expect(magicNumberFindings(parse('src/b.ts', exported)).map((finding) => finding.text.split(';')[0])).toEqual(['sihirli sayı 800']);
  });
});

describe('magicNumberFindings in UPPER_SNAKE constants (review 6)', () => {
  it('frees a constant’s number or table, but not the numbers of a function it holds', () => {
    const lines = ['export const LIMITS = { max: 50, steps: [5, 10] };', 'export const WAIT = () => send(700);', 'export const RETRY = 3;'];
    expect(magicNumberFindings(parse('src/limits.ts', lines)).map((finding) => finding.text.split(';')[0])).toEqual(['sihirli sayı 700']);
  });
});
