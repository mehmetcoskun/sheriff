import { describe, expect, it } from 'vitest';
import { sharedConstantFindings } from '#src/steps/structure/shared-constants';
import { indexOf } from './fixture';

const run = (files: Record<string, string[]>): string[] =>
  sharedConstantFindings(indexOf(files)).map((finding) => `${finding.file}:${String(finding.line)} ${finding.text}`);

const message = (name: string, source: string): string => `aynı sabit iki dosyada: ${name} (asıl: ${source}); ortak dosyada durmalı`;
const pair = (first: string, second: string): string[] => run({ 'src/a.ts': [`const SIZE = ${first};`], 'src/b.ts': [`const SIZE = ${second};`] });

describe('shared constants (R3.12, R10.1)', () => {
  it('fails the same UPPER_SNAKE constant with the same value in two source files, view settings included', () => {
    expect(run({ 'src/a.ts': ['const ICON_SIZE = 18;'], 'src/b.ts': ['const ICON_SIZE = 18;'] })).toEqual([`src/b.ts:1 ${message('ICON_SIZE', 'src/a.ts:1')}`]);
  });

  it('reports the copy, not the shared definition: a constants file first, then an exported one', () => {
    const files = { 'src/a/calendar.ts': ['const DAY_MS = 86_400_000;'], 'src/z/durations.ts': ['export const DAY_MS = 86400000;'] };
    expect(run(files)).toEqual([`src/a/calendar.ts:1 ${message('DAY_MS', 'src/z/durations.ts:1')}`]);
    const named = { 'src/a/guard.ts': ['export const BEARER = "Bearer ";'], 'src/z/mcp.constants.ts': ["export const BEARER = 'Bearer ';"] };
    expect(run(named)).toEqual([`src/a/guard.ts:1 ${message('BEARER', 'src/z/mcp.constants.ts:1')}`]);
  });

  it('compares values as the program reads them, not as they are typed', () => {
    const same = [
      ['1000', '1_000'],
      ["'abc'", '"abc"'],
      ['42', '42 as const'],
      ['{a: 1}', '{ a: 1 }'],
      ["['x', 'y']", "[ 'x',\n  'y' ]"],
      ['/^a$/u', '/^a$/u'],
      ['60 * 1000', '60 * 1_000'],
      ['Math.PI * 2', 'Math.PI * 2'],
    ];
    for (const [first = '', second = ''] of same) expect(pair(first, second)).toHaveLength(1);
    for (const [first = '', second = ''] of [
      ["'a  b'", "'a b'"],
      ['16', '20'],
      ['/a/', '/a/i'],
      ['1', "'1'"],
    ])
      expect(pair(first, second)).toEqual([]);
  });
});

describe('shared constants: only what is proven (R10.0)', () => {
  it('follows a name to its value: two own bases differ, two equal ones and one shared import are the same', () => {
    expect(run({ 'src/a.ts': ['const BASE = 30;', 'const MS = BASE * 1000;'], 'src/b.ts': ['const BASE = 15;', 'const MS = BASE * 1000;'] })).toEqual([]);
    const shared = {
      'src/base.ts': ['export const base = 1;'],
      'src/a.ts': ["import { base } from './base';", 'const SIZE = base * 2;'],
      'src/b.ts': ["import { base } from './base';", 'const SIZE = base * 2;'],
    };
    expect(run(shared)).toEqual([`src/b.ts:2 ${message('SIZE', 'src/a.ts:2')}`]);
  });

  it('gives no verdict on calls, new, functions and reads of the run time', () => {
    const unknown = [
      'Date.now()',
      'randomUUID()',
      'new Map()',
      'new Set(getCountries())',
      'COUNTRIES.map((country) => country.code)',
      'process.env.API_URL',
      'import.meta.env.VITE_API_URL',
      'window.location.origin',
      '() => 1',
      "{ ...loadA(), mode: 'prod' }",
    ];
    for (const value of unknown) expect(pair(value, value)).toEqual([]);
    expect(pair("{ ...loadA(), mode: 'prod' }", "{ ...loadB(), mode: 'prod' }")).toEqual([]);
  });

  it('gives no verdict on a constant something changes, directly or through another name', () => {
    expect(run({ 'src/a.ts': ['const SEEN: string[] = [];', 'SEEN.push("x");'], 'src/b.ts': ['const SEEN: string[] = [];'] })).toEqual([]);
    expect(
      run({ 'src/a.ts': ['const STATE = { count: 0 };', 'export const bump = () => { STATE.count += 1; };'], 'src/b.ts': ['const STATE = { count: 0 };'] }),
    ).toEqual([]);
    const indirect = { 'src/a.ts': ['const LIST = [1];', 'const other = LIST;', 'other.push(2);'], 'src/b.ts': ['const LIST = [1];'] };
    expect(run(indirect)).toEqual([]);
  });
});

describe('shared constants: what is left out (R10.1)', () => {
  it('leaves test code out, test files and helpers under a test folder alike', () => {
    const files = {
      'src/a.ts': ['export const STATUS_APPROVED = 4;'],
      'src/a.test.ts': ['const STATUS_APPROVED = 4;'],
      'test/helpers/catalog.ts': ['export const STATUS_APPROVED = 4;'],
    };
    expect(run(files)).toEqual([]);
  });

  it('passes a camelCase or let binding, a function-local constant and a declaration file', () => {
    const files = {
      'src/a.ts': ['const ICON_SIZE = 18;', 'const iconSize = 18;', 'let LIMIT = 1;'],
      'src/b.ts': [
        'const ICON_SIZE = 20;',
        'const iconSize = 18;',
        'let LIMIT = 1;',
        'export function g() {',
        '  const ICON_SIZE = 18;',
        '  return ICON_SIZE;',
        '}',
      ],
      'src/types.d.ts': ['declare const ICON_SIZE = 18;'],
    };
    expect(run(files)).toEqual([]);
  });
});
