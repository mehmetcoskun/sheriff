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

describe('translatorTypes across files (B2)', () => {
  it('follows a translator type through tsconfig and package.json aliases, renames and re-exports', () => {
    const shared = parse('src/i18n/translate.ts', ['export type Translate = (key: string) => string;']);
    const barrel = parse('src/i18n/index.ts', ["export type { Translate as Tr } from './translate';", "export * from './translate';"]);
    const user = parse('src/features/audit.ts', [
      "import type { Translate } from '@/i18n/translate';",
      "import type { Tr as Renamed } from '#/i18n';",
      "import type { Translate as Star } from '#/i18n/index';",
      'export const one = (t: Translate) => t;',
      'export const two = (t: Renamed) => t;',
      'export const three = (t: Star) => t;',
    ]);
    const aliases = [
      { prefix: '@/', target: 'src/' },
      { prefix: '#/', target: 'src/' },
    ];
    expect(singleLetterFindings(user, translatorTypes([shared, barrel, user], aliases))).toEqual([]);
    expect(singleLetterFindings(user, translatorTypes([shared, barrel, user])).map((finding) => finding.line)).toEqual([4, 5, 6]);
  });

  it('does not free t typed with an unrelated type of the same name, or a re-export cycle', () => {
    const shared = parse('src/i18n/translate.ts', ['export type Translate = (key: string) => string;']);
    const unrelated = parse('src/billing/translate.ts', ['export type Translate = { amount: number };']);
    const loop = parse('src/loop/index.ts', ["export * from './again';"]);
    const again = parse('src/loop/again.ts', ["export * from './index';"]);
    const user = parse('src/features/audit.ts', [
      "import type { Translate } from '../billing/translate';",
      "import type { Translate as Outside } from 'some-library';",
      "import type { Translate as Looped } from '../loop';",
      'interface TFunction { size: number }',
      'export const one = (t: Translate) => t;',
      'export const two = (t: Outside) => t;',
      'export const three = (t: Looped) => t;',
      'export const four = (t: TFunction) => t;',
    ]);
    const findings = singleLetterFindings(user, translatorTypes([shared, unrelated, loop, again, user]));
    expect(findings.filter((finding) => letterOf(finding.text) === 't').map((finding) => finding.line)).toEqual([5, 6, 7, 8]);
  });
});

describe('translatorTypes through object types (B2)', () => {
  const shared = parse('src/lib/translate.ts', ['export type Translate = (key: string, options?: Record<string, unknown>) => string;']);
  const context = parse('src/lib/context.ts', ["import type { Translate } from '@/lib/translate';", 'export interface Context { t: Translate; size: number }']);
  const aliases = [{ prefix: '@/', target: 'src/' }];

  it('frees t destructured from an object type alias or an imported interface whose t is a translator, also through an annotated parameter', () => {
    const user = parse('src/features/steps.ts', [
      "import type { Translate } from '@/lib/translate';",
      "import type { Context } from '@/lib/context';",
      'type StepContext = { t: Translate; size: number };',
      'export const one = ({ t }: StepContext) => t;',
      'export const two = ({ t }: Context) => t;',
      'export const three = (context: StepContext) => {',
      '  const { t } = context;',
      '  return t;',
      '};',
      'export const four = (value: unknown, typed: Context) => {',
      '  const { t }: Context = typed;',
      '  return [t, value];',
      '};',
    ]);
    expect(singleLetterFindings(user, translatorTypes([shared, context, user], aliases))).toEqual([]);
  });

  it('keeps t red when the object type gives it another type, or the value has no written type', () => {
    const user = parse('src/features/steps.ts', [
      'type Other = { t: number };',
      'export const one = ({ t }: Other) => t;',
      'export const two = (context: Other) => {',
      '  const { t } = context;',
      '  return t;',
      '};',
      'export const three = (context: unknown) => {',
      '  const { t } = context as { t: number };',
      '  return t;',
      '};',
    ]);
    expect(singleLetterFindings(user, translatorTypes([shared, context, user], aliases)).map((finding) => finding.line)).toEqual([2, 4, 8]);
  });
});

describe('translatorTypes fidelity (S1)', () => {
  const shared = parse('src/i18n/translate.ts', ['export type Translate = (key: string) => string;']);
  const other = parse('src/i18n/other.ts', ['export type Translate = number;']);
  const aliases = [{ prefix: '@/', target: 'src/' }];
  const redLines = (user: ReturnType<typeof parse>, sources = [shared, other, user], paths = aliases): number[] =>
    singleLetterFindings(user, translatorTypes(sources, paths))
      .filter((finding) => letterOf(finding.text) === 't')
      .map((finding) => finding.line ?? 0);

  it('frees only the TFunction of an i18n package, never one of another package, a global or an unresolved alias', () => {
    const user = parse('src/features/a.ts', [
      "import type { TFunction } from 'i18next';",
      "import type { TFunction as Hook } from 'react-i18next';",
      "import type * as I18n from 'next-i18next';",
      "import type { TFunction as Foreign } from 'some-other-pkg';",
      "import type { TFunction as Renamed } from 'react';",
      "import type * as Lodash from 'lodash';",
      "import type { Translate as Missing } from '@/does/not/exist';",
      'export const one = (t: TFunction) => t;',
      'export const two = (t: Hook) => t;',
      'export const three = (t: I18n.TFunction) => t;',
      'export const four = (t: Foreign) => t;',
      'export const five = (t: Renamed) => t;',
      'export const six = (t: Lodash.TFunction) => t;',
      'export const seven = (t: Missing) => t;',
    ]);
    expect(redLines(user)).toEqual([11, 12, 13, 14]);
    const global = parse('src/features/b.ts', ['export const one = (t: TFunction) => t;']);
    expect(redLines(global)).toEqual([1]);
  });

  it('resolves the left side of a qualified name: an app module namespace by its export, a local namespace never', () => {
    const user = parse('src/features/c.ts', [
      "import type * as Shared from '@/i18n/translate';",
      "import type * as Other from '@/i18n/other';",
      'declare namespace Local { export type Translate = number; }',
      'export const one = (t: Shared.Translate) => t;',
      'export const two = (t: Other.Translate) => t;',
      'export const three = (t: Local.Translate) => t;',
    ]);
    expect(redLines(user)).toEqual([5, 6]);
  });

  it('lets an explicit re-export win over a star export, in either order', () => {
    for (const lines of [
      ["export * from './translate';", "export type { Translate } from './other';"],
      ["export type { Translate } from './other';", "export * from './translate';"],
    ]) {
      const barrel = parse('src/i18n/index.ts', lines);
      const user = parse('src/features/d.ts', ["import type { Translate } from '@/i18n';", 'export const one = (t: Translate) => t;']);
      expect(redLines(user, [shared, other, barrel, user])).toEqual([2]);
    }
  });

  it('picks the longest matching alias, as TypeScript does', () => {
    const vendor = parse('src/vendor/translate.ts', ['export type Translate = (key: string) => string;']);
    const local = parse('src/lib/translate.ts', ['export type Translate = number;']);
    const user = parse('src/features/e.ts', ["import type { Translate } from '@/lib/translate';", 'export const one = (t: Translate) => t;']);
    const paths = [
      { prefix: '@/', target: 'src/' },
      { prefix: '@/lib/', target: 'src/vendor/' },
    ];
    expect(redLines(user, [vendor, local, user], paths)).toEqual([]);
  });
});

describe('translatorTypes object members and scope (S1)', () => {
  const shared = parse('src/i18n/translate.ts', ['export type Translate = (key: string) => string;']);
  const aliases = [{ prefix: '@/', target: 'src/' }];
  const redLines = (user: ReturnType<typeof parse>): number[] =>
    singleLetterFindings(user, translatorTypes([shared, user], aliases))
      .filter((finding) => letterOf(finding.text) === 't')
      .map((finding) => finding.line ?? 0);

  it('frees t through an optional union, an extended interface, an intersection and a method signature', () => {
    const user = parse('src/features/f.ts', [
      "import type { Translate } from '@/i18n/translate';",
      'interface Base { t: Translate }',
      'interface Context extends Base { size: number }',
      'type Joined = Base & { size: number };',
      'type Method = { t(key: string): string };',
      'export const one = (t: Translate | undefined) => t;',
      'export const two = ({ t }: Context) => t;',
      'export const three = ({ t }: Joined) => t;',
      'export const four = ({ t }: Method) => t;',
      'export const five = (t: Translate | number) => t;',
    ]);
    expect(redLines(user)).toEqual([10]);
  });

  it('reads the type of the value t is destructured from in its own scope, not an outer parameter of the same name', () => {
    const user = parse('src/features/g.ts', [
      "import type { Translate } from '@/i18n/translate';",
      'type Context = { t: Translate };',
      'export const one = (context: Context) => (other: unknown) => {',
      '  const context = other as { t: number };',
      '  const { t } = context;',
      '  return t;',
      '};',
      'export const two = (context: Context) => (context: { t: number }) => {',
      '  const { t } = context;',
      '  return t;',
      '};',
      'export const three = (context: Context) => {',
      '  const { t } = context;',
      '  return t;',
      '};',
    ]);
    expect(redLines(user)).toEqual([5, 9]);
  });
});

describe('translatorTypes through a local re-export of a package TFunction (S2)', () => {
  const user = parse('src/features/label.ts', ["import type { TFunction } from '../i18n';", 'export const label = (t: TFunction) => t;']);
  const letters = (barrel: string[]) =>
    singleLetterFindings(user, translatorTypes([parse('src/i18n.ts', barrel), user])).map((finding) => letterOf(finding.text));

  it.each([
    ['export … from', ["export type { TFunction } from 'i18next';"]],
    ['import then export', ["import type { TFunction } from 'react-i18next';", 'export type { TFunction };']],
    ['export * from', ["export * from 'i18next';"]],
  ])('frees t typed with i18next’s TFunction re-exported by %s', (_form, barrel) => {
    expect(letters(barrel)).toEqual([]);
  });

  it.each([
    ['another package', ["export type { TFunction } from 'some-other-pkg';"]],
    ['a star export of another package', ["export * from 'some-other-pkg';"]],
    ['a renamed other export', ["export type { TOptions as TFunction } from 'i18next';"]],
  ])('keeps t red when the re-export is %s', (_form, barrel) => {
    expect(letters(barrel)).toEqual(['t']);
  });

  it('keeps t red when two star exports give different TFunction types, which TypeScript exports neither of', () => {
    const one = parse('src/one.ts', ['export type TFunction = (key: string) => string;']);
    const two = parse('src/two.ts', ['export type TFunction = (key: string) => string;']);
    const barrel = parse('src/i18n.ts', ["export * from './one';", "export * from './two';"]);
    expect(singleLetterFindings(user, translatorTypes([one, two, barrel, user])).map((finding) => letterOf(finding.text))).toEqual(['t']);
    const single = parse('src/i18n.ts', ["export * from './one';"]);
    expect(singleLetterFindings(user, translatorTypes([one, single, user]))).toEqual([]);
  });
});

describe('translatorTypes with the same barrel named twice', () => {
  it('frees t typed with a union of two TFunction types from one barrel, each followed on its own', () => {
    const barrel = parse('src/i18n.ts', ["export type { TFunction } from 'i18next';"]);
    const user = parse('src/features/label.ts', [
      "import type { TFunction } from '../i18n';",
      "export const label = (t: TFunction<'a'> | TFunction<'b'>) => t;",
    ]);
    expect(singleLetterFindings(user, translatorTypes([barrel, user]))).toEqual([]);
  });
});
