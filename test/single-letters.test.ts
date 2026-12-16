import { describe, expect, it } from 'vitest';
import { singleLetterFindings } from '#src/steps/structure/single-letters';
import { parse } from './fixture';

const namesOf = (lines: string[], path = 'src/a.tsx'): string[] =>
  singleLetterFindings(parse(path, lines)).map((finding) => finding.text.split(';')[0]?.slice('tek harfli ad: '.length) ?? '');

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
      'for (const k of []) {}',
      'for (const k in {}) {}',
      'export const doubled = [1].map((value, i) => value * i);',
      'export const summed = [1].reduce((sum, value, j) => sum + value + j, 0);',
      'export const rows = Array.from({ length: 2 }, (_, i) => i);',
    ];
    expect(namesOf(lines)).toEqual([]);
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
