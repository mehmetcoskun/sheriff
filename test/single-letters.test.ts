import { describe, expect, it } from 'vitest';
import { singleLetterFindings } from '#src/steps/structure/single-letters';
import { translatorTypes } from '#src/steps/structure/translator-types';
import { parse } from './fixture';

const letterOf = (text: string): string => text.split(';')[0]?.slice('tek harfli ad: '.length) ?? '';

const namesOf = (lines: string[], path = 'src/a.tsx'): string[] => {
  const source = parse(path, lines);
  return singleLetterFindings(source, translatorTypes([source])).map((finding) => letterOf(finding.text));
};

describe('singleLetterFindings', () => {
  it('fails single-letter variables, parameters, catch bindings, imports and type parameters', () => {
    const lines = [
      "import x from './x';",
      'export function total<T>(a: number, { b }: { b: number }): number {',
      '  const c = a + b;',
      '  try { return c; } catch (e) { return x; }',
      '}',
    ];
    expect(namesOf(lines)).toEqual(['x', 'T', 'a', 'b', 'c', 'e']);
  });

  it('allows any letter as a for counter and i/j as the index of an array callback', () => {
    const lines = [
      'for (let i = 0; i < 2; i += 1) {}',
      'for (let n = 2, m = 0; n > m; n -= 1) {}',
      'export const doubled = [1].map((value, i) => value * i);',
      'export const summed = [1].reduce((sum, value, j) => sum + value + j, 0);',
      'export const rows = Array.from({ length: 2 }, (_, i) => i);',
    ];
    expect(namesOf(lines)).toEqual([]);
  });

  it('fails a single-letter for…of item and for…in key, which are no counters (R11.8)', () => {
    expect(namesOf(['for (const c of []) {}', 'for (const k in {}) {}', 'for (const [a, b] of []) {}', 'for (const item of []) {}'])).toEqual([
      'c',
      'k',
      'a',
      'b',
    ]);
  });

  it('fails a single-letter callback value and an index named other than i or j', () => {
    expect(namesOf(['export const doubled = [1].map((v, k) => v * k);'])).toEqual(['v', 'k']);
    expect(namesOf(['export const other = Set.from([], (_, i) => i);'])).toEqual(['i']);
  });

  it('allows t only when it is the translation function', () => {
    const lines = [
      "import type { TFunction } from 'i18next';",
      'export function Title() {',
      '  const { t } = useTranslation();',
      '  return t;',
      '}',
      'export const label = (t: TFunction) => t;',
      'export const fixed = i18n.t;',
      'export const other = (t: number) => t;',
    ];
    expect(namesOf(lines)).toEqual(['t']);
  });

  it('allows _ for an unused binding but not once it is read', () => {
    expect(namesOf(['export const first = [1].map((_, index) => index);'])).toEqual([]);
    expect(namesOf(["import _ from 'lodash';", 'export const copy = _.clone({});'])).toEqual(['_']);
  });

  it("keeps a library's own exported name, but not a single letter chosen while importing", () => {
    const lines = [
      "import { z } from 'zod';",
      "import { Plus, X } from 'lucide-react';",
      "import { schema as s } from './schema';",
      "import * as r from './r';",
    ];
    expect(namesOf(lines)).toEqual(['s', 'r']);
  });

  it('leaves property names alone', () => {
    expect(namesOf(['export const point = { x: 1, y: 2 };', 'export type Point = { x: number };'])).toEqual([]);
  });
});

describe('singleLetterFindings translator and declarations', () => {
  it('allows t typed as a translator: a key-to-text function type or an alias of one, also imported from another file', () => {
    const lines = [
      'type Translate = (key: string, fallback?: string) => string;',
      'export const label = (t: Translate) => t;',
      'export const inline = (t: (key: string) => string) => t;',
      'export const local: Translate = (key) => key;',
      'export function wrong(t: (count: number) => string) { return t; }',
      'export function other(t: (key: string) => number) { return t; }',
    ];
    expect(namesOf(lines)).toEqual(['t', 't']);
    const shared = parse('src/i18n/translate.ts', ['export type Translate = (key: string) => string;']);
    const user = parse('src/features/audit.ts', [
      "import type { Translate } from '../i18n/translate';",
      'export const text = (t: Translate) => t;',
      'const t: Translate = (key) => key;',
    ]);
    expect(singleLetterFindings(user, translatorTypes([shared, user]))).toEqual([]);
    expect(singleLetterFindings(user, translatorTypes([user])).map((finding) => letterOf(finding.text))).toEqual(['t', 't']);
    expect(namesOf(['export const nested = ({ t }: { t: (key: string) => string }) => t;', 'export const plain = ({ t }: { t: number }) => t;'])).toEqual([
      't',
    ]);
  });

  it('fails single-letter function, class, type, interface and enum names', () => {
    const lines = [
      'function f() { return 1; }',
      'export class C {}',
      'export const made = class D {};',
      'export type T = number;',
      'export interface I { size: number }',
      'export enum E { One }',
      'export const g = function h() { return f; };',
    ];
    expect(namesOf(lines)).toEqual(['f', 'C', 'D', 'T', 'I', 'E', 'g', 'h']);
  });

  it('follows aliases of translator aliases across files, and stops at a cycle', () => {
    const shared = parse('src/i18n/translate.ts', ['export type Translate = (key: string) => string;', 'export type Other = Translate;']);
    const user = parse('src/features/audit.ts', [
      "import type { Other } from '../i18n/translate';",
      'type Mine = Other;',
      'type Loop = Back;',
      'type Back = Loop;',
      'export const one = (t: Mine) => t;',
      'export const two = (t: Loop) => t;',
    ]);
    expect(singleLetterFindings(user, translatorTypes([shared, user])).map((finding) => finding.line)).toEqual([6]);
  });

  it('frees only the binding read from the t key of a translation hook', () => {
    const lines = [
      'const { t, ready: r } = useTranslation();',
      'const { ready: t } = useTranslation();',
      'const { t: translate } = useTranslation();',
      'export const used = [t, r, translate];',
    ];
    expect(namesOf(lines)).toEqual(['r', 't']);
  });

  it('judges each _ by the reads in its own scope, never by property names', () => {
    expect(namesOf(['export function clean(_, value) { return value._; }', 'export const keyed = { _: 1 };'])).toEqual([]);
    expect(namesOf(['export const first = [1].map((_, index) => index);', 'export const second = [1].map((_) => _ + 1);'])).toEqual(['_']);
    expect(namesOf(['export function typed(_: number, used: { _: number }) { return used; }'])).toEqual([]);
    expect(namesOf(['export function outer(_: number) { const inner = (_: number) => _; return inner; }']).length).toBe(1);
  });
});
