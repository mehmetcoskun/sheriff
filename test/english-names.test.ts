import { describe, expect, it } from 'vitest';
import { englishNameFindings } from '#src/steps/structure/english-names';
import { namingFindings } from '#src/steps/structure/naming';
import { parse } from './fixture';

const namesIn = (lines: string[]): string[] =>
  englishNameFindings(parse('src/a.ts', lines)).map((finding) => `${String(finding.line)} ${finding.text.split(': ')[1] ?? ''}`);

describe('English names (R1.14)', () => {
  it('fails non-ASCII letters in every name the code declares', () => {
    const lines = [
      'export const tutarı = 1;',
      'export function öde(miktar: number, { kişi }: { kişi: string }, ...öteki: number[]): number { return miktar; }',
      'export class Sepet { ürün = 1; topla(): number { return 0; } }',
      'export type Ödeme = { şube: string };',
      "export enum Sıra { Açık = 'open' }",
      "import şema from './schema';",
      "import { schema as şablon } from './schema';",
      'try { void 0; } catch (hata_ı) { void hata_ı; }',
    ];
    expect(namesIn(lines)).toEqual([
      '1 tutarı',
      '2 öde',
      '2 kişi',
      '2 öteki',
      '2 kişi',
      '3 ürün',
      '4 Ödeme',
      '4 şube',
      '5 Sıra',
      '5 Açık',
      '6 şema',
      '7 şablon',
      '8 hata_ı',
    ]);
  });

  it('leaves object keys, strings, comments and a library’s own import name alone', () => {
    const lines = [
      '// ödeme',
      "export const map = { 'şehir': 'city', ülke: 'country' };",
      "export const text = 'Ödeme';",
      "import { çeviri } from 'kütüphane';",
    ];
    expect(namesIn(lines)).toEqual([]);
  });

  it('names a non-ASCII file or folder as not English', () => {
    expect(namingFindings('src/ödeme/cart.ts', null)).toEqual([{ file: 'src/ödeme/cart.ts', text: 'klasör adı İngilizce olmalı (ASCII dışı harf): ödeme' }]);
    expect(namingFindings('src/sepet-özeti.ts', null)).toEqual([{ file: 'src/sepet-özeti.ts', text: 'dosya adı İngilizce olmalı (ASCII dışı harf)' }]);
    expect(namingFindings('src/cart-summary.ts', null)).toEqual([]);
  });
});

describe('englishNameFindings type positions and letters (R9.4)', () => {
  it('fails parameter names of function types, declared functions and signatures, and a fixed computed key', () => {
    const lines = [
      'type Handler = (öğe: string) => void;',
      'declare function run(öğe: string): void;',
      'interface Api { run(şey: number): void; (sıra: number): void; new (kök: number): Api }',
      'type Make = new (ürün: number) => Api;',
      "export class Example { ['ödeme']() {} }",
    ];
    expect(englishNameFindings(parse('src/a.ts', lines)).map((finding) => `${String(finding.line)} ${finding.text}`)).toEqual([
      '1 ad İngilizce olmalı (ASCII dışı harf): öğe',
      '2 ad İngilizce olmalı (ASCII dışı harf): öğe',
      '3 ad İngilizce olmalı (ASCII dışı harf): şey',
      '3 ad İngilizce olmalı (ASCII dışı harf): sıra',
      '3 ad İngilizce olmalı (ASCII dışı harf): kök',
      '4 ad İngilizce olmalı (ASCII dışı harf): ürün',
      '5 ad İngilizce olmalı (ASCII dışı harf): ödeme',
    ]);
  });

  it('counts letters only, a decomposed one included, not an emoji or a symbol', () => {
    const lines = ["type User = { '💡': string; '→': number };", 'const s\u0327ehir = 1;', 'export const all = [s\u0327ehir];'];
    expect(englishNameFindings(parse('src/a.ts', lines)).map((finding) => finding.line)).toEqual([2]);
  });
});

describe('englishNameFindings named tuples, template keys and marks (review 12)', () => {
  it('fails a named tuple member and a template literal key with no holes', () => {
    expect(namesIn(['type Order = [ürün: string, count: number];', 'export class C {', '  [`şifre`]() {}', '}'])).toEqual(['1 ürün', '3 şifre']);
    expect(namesIn(['const part = "x";', 'export class C {', '  [`a${part}`]() {}', '}'])).toEqual([]);
  });

  it('counts a mark only on a letter: an emoji with a variation selector is no letter, a mark composing with nothing is', () => {
    expect(namesIn(["type User = { '\u2764\ufe0f ': string; '\u263a\ufe0f': number };"])).toEqual([]);
    expect(namesIn(['const n\u0308ame = 1;', 'export const all = [n\u0308ame];'])).toEqual(['1 n\u0308ame']);
  });
});
