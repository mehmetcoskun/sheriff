import { describe, expect, it } from 'vitest';
import { codeIndex } from '#src/steps/i18n/code-index';
import { sharedConstantFindings } from '#src/steps/structure/shared-constants';
import { parse } from './fixture';

const run = (files: Record<string, string[]>): string[] => {
  const sources = Object.entries(files).map(([path, lines]) => parse(path, lines));
  const paths = new Set(sources.map((source) => source.path));
  const index = codeIndex(sources, [], (target) => [`${target}.ts`, target].find((path) => paths.has(path)) ?? null);
  return sharedConstantFindings(index).map((finding) => `${finding.file}:${String(finding.line)} ${finding.text}`);
};

const message = (name: string, earlier: string): string => `aynı sabit iki dosyada: ${name} (önce: ${earlier}); ortak dosyada durmalı`;

describe('shared constants (R3.12, R10.1)', () => {
  it('fails an UPPER_SNAKE constant two source files define with the same value, view settings included', () => {
    const files = { 'src/b.ts': ['export const ICON_SIZE = 18;'], 'src/a.ts': ['const ICON_SIZE = 18;'] };
    expect(run(files)).toEqual([`src/b.ts:1 ${message('ICON_SIZE', 'src/a.ts:1')}`]);
  });

  it('compares values as the program reads them, not as they are typed', () => {
    const pairs = [
      ['1000', '1_000'],
      ["'abc'", '"abc"'],
      ['42', '42 as const'],
      ['{a: 1}', '{ a: 1 }'],
      ["['x', 'y']", "[ 'x',\n  'y' ]"],
      ['/^a$/u', '/^a$/u'],
    ];
    for (const [first = '', second = ''] of pairs)
      expect(run({ 'src/a.ts': [`export const SIZE = ${first};`], 'src/b.ts': [`export const SIZE = ${second};`] })).toHaveLength(1);
  });

  it('passes values that only look alike: string content, regex flags and different values', () => {
    const pairs = [
      ["'a  b'", "'a b'"],
      ['16', '20'],
      ['/a/', '/a/i'],
      ['1', "'1'"],
    ];
    for (const [first = '', second = ''] of pairs)
      expect(run({ 'src/a.ts': [`export const SIZE = ${first};`], 'src/b.ts': [`export const SIZE = ${second};`] })).toEqual([]);
  });
});

describe('shared constants: names and calls inside a value (R10.0)', () => {
  it('follows a name inside a value to its declaration: two own bases differ, one shared base is the same', () => {
    expect(run({ 'src/a.ts': ['const base = 1;', 'export const SIZE = base;'], 'src/b.ts': ['const base = 2;', 'export const SIZE = base;'] })).toEqual([]);
    expect(
      run({
        'src/a.ts': ['const SECONDS = 30;', 'export const TIMEOUT_MS = SECONDS * 1000;'],
        'src/b.ts': ['const SECONDS = 15;', 'export const TIMEOUT_MS = SECONDS * 1000;'],
      }),
    ).toEqual([]);
    const sameBase = { 'src/a.ts': ['const base = 1;', 'export const SIZE = base;'], 'src/b.ts': ['const base = 1;', 'export const SIZE = base;'] };
    expect(run(sameBase)).toEqual([`src/b.ts:2 ${message('SIZE', 'src/a.ts:2')}`]);
    const written = {
      'src/a.ts': ['let base = 1;', 'export const SIZE = base;', 'export const grow = () => { base += 1; };'],
      'src/b.ts': ['let base = 1;', 'export const SIZE = base;'],
    };
    expect(run(written)).toEqual([]);
    const shared = {
      'src/base.ts': ['export const base = 1;'],
      'src/a.ts': ["import { base } from './base';", 'export const SIZE = base * 2;'],
      'src/b.ts': ["import { base } from './base';", 'export const SIZE = base * 2;'],
    };
    expect(run(shared)).toEqual([`src/b.ts:2 ${message('SIZE', 'src/a.ts:2')}`]);
  });

  it('gives no verdict on a call to a global, and reads one to a package export as that export', () => {
    expect(run({ 'src/a.ts': ['export const NOW = Date.now();'], 'src/b.ts': ['export const NOW = Date.now();'] })).toEqual([]);
    expect(run({ 'src/a.ts': ['export const WHEN = new Date();'], 'src/b.ts': ['export const WHEN = new Date();'] })).toEqual([]);
    expect(run({ 'src/a.ts': ['export const SEED = Math.random();'], 'src/b.ts': ['export const SEED = Math.random();'] })).toEqual([]);
    const supported = ["import { getCountries } from 'libphonenumber-js';", 'export const SUPPORTED = new Set<string>(getCountries());'];
    expect(run({ 'src/a.ts': supported, 'src/b.ts': supported })).toEqual([`src/b.ts:2 ${message('SUPPORTED', 'src/a.ts:2')}`]);
  });

  it('reads the same code over the same declaration as one value, its own parameters renamed alike', () => {
    const list = ["export const COUNTRIES = [{ code: 'tr' }];"];
    const options = (name: string): string[] => [
      "import { COUNTRIES } from './countries';",
      `export const OPTIONS = COUNTRIES.map((${name}) => ({ value: ${name}.code }));`,
    ];
    expect(run({ 'src/countries.ts': list, 'src/a.ts': options('country'), 'src/b.ts': options('item') })).toEqual([
      `src/b.ts:2 ${message('OPTIONS', 'src/a.ts:2')}`,
    ]);
    const other = ["import { COUNTRIES } from './countries';", 'export const OPTIONS = COUNTRIES.map((country) => ({ value: country }));'];
    expect(run({ 'src/countries.ts': list, 'src/a.ts': options('country'), 'src/b.ts': other })).toEqual([]);
  });
});

describe('shared constants: what is left out (R10.1)', () => {
  it('leaves test code out, test files and helpers under a test folder alike', () => {
    const files = {
      'src/a.ts': ['export const STATUS_APPROVED = 4;'],
      'src/a.test.ts': ['const STATUS_APPROVED = 4;'],
      'test/helpers/catalog.ts': ['export const STATUS_APPROVED = 4;'],
      'test/e2e/flow.e2e-spec.ts': ['const STATUS_APPROVED = 4;'],
    };
    expect(run(files)).toEqual([]);
  });

  it('passes a camelCase or let binding, a function-local constant, one file defining it twice and a declaration file', () => {
    const files = {
      'src/a.ts': ['const ICON_SIZE = 18;', 'const iconSize = 18;', 'let LIMIT = 1;', 'function f() {', '  const ICON_SIZE = 18;', '  return ICON_SIZE;', '}'],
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
