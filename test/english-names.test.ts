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
