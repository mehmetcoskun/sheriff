import { describe, expect, it } from 'vitest';
import { turkishTextFindings } from '#src/steps/i18n/turkish-text';
import { parse } from './fixture';

const LOCALES = ['src/locales'];
const linesOf = (path: string, lines: string[]): (number | undefined)[] => turkishTextFindings(parse(path, lines), LOCALES).map((finding) => finding.line);

describe('turkishTextFindings (R3.9)', () => {
  it('fails Turkish in a string, a template and JSX text', () => {
    const lines = [
      "export const title = 'Sepet boş';",
      'export const log = (id: string) => `Sipariş ${id} ödenemedi`;',
      'export const View = () => <p>Ödeme alındı</p>;',
    ];
    expect(linesOf('src/a.tsx', lines)).toEqual([1, 2, 3]);
    expect(turkishTextFindings(parse('src/a.ts', ["export const a = 'Sepet boş';"]), LOCALES)[0]?.text).toBe(
      'kullanıcıya görünen Türkçe metin çeviri dosyasında olmalı (görünmüyorsa İngilizce yaz): "Sepet boş"',
    );
  });

  it('passes English text, comments, translation files, tests, keys, types and module names', () => {
    const lines = [
      '// Ödeme ekranı',
      "import data from './ödeme';",
      "export type Kind = 'ödeme';",
      "export const map = { 'ödeme': 'payment' };",
      "export const text = 'Cart is empty';",
    ];
    expect(linesOf('src/a.ts', lines)).toEqual([]);
    expect(linesOf('src/locales/tr.ts', ["export default { empty: 'Sepet boş' };"])).toEqual([]);
    expect(linesOf('src/a.test.ts', ["it('boş sepet', () => {});"])).toEqual([]);
  });

  it('keeps single letters and a language’s own name, as a language picker shows it', () => {
    const lines = [
      "export const letter = 'ş';",
      "export const NAMES = { tr: 'Türkçe', tk: 'Türkmen dili' };",
      'export const hole = `Kur ${rate} için yok`;',
      "export const word = 'Türkçesi';",
    ];
    expect(linesOf('src/a.ts', lines)).toEqual([3, 4]);
  });
});
