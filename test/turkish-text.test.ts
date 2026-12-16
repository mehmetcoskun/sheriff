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

  it('keeps a language’s name only beside its code, and reads keys and module paths as names', () => {
    const lines = [
      "export const LANGUAGES = [{ value: 'tr', label: 'Türkçe' }];",
      "export const TITLE = 'Türkçe';",
      "export const city = LABELS['şehir'];",
      "export const page = require('./ödeme');",
      "export const sample = { name: 'Ayşe Demir', clinic: 'Örnek Klinik' };",
      "export const other = (language: string) => (language === 'tr' ? 'English' : 'Türkçe');",
      "export const wrong = (language: string) => (language === 'en' ? 'English' : 'Türkçe');",
    ];
    expect(linesOf('src/a.ts', lines)).toEqual([2, 5, 5, 7]);
  });

  it('reads JSX character references and decomposed letters as they are shown', () => {
    const decomposed = 'S\u0327ifre';
    const lines = [
      'export const A = () => <span>&#350;ifre</span>;',
      'export const B = () => <b title="&scedil;ifre">x</b>;',
      `export const c = '${decomposed}';`,
      "export const d = '&#350;ifre';",
    ];
    expect(linesOf('src/a.tsx', lines)).toEqual([1, 2, 3]);
  });
});

describe('turkishTextFindings language pickers (review 10)', () => {
  it('keeps a language’s name in a picker element or beside a locale code, but not beside a country or a sum', () => {
    const source = [
      'export const A = () => <option value="tr">Türkçe</option>;',
      'export const B = () => <SelectItem value="tr-TR" label="Türkçe" />;',
      "export const C = [{ value: 'tr-TR', label: 'Türkçe' }];",
      "export const D = { country: 'tr', title: 'Türkçe' };",
      "export const e = (prefix: string) => (prefix + 'tr' ? 'Türkçe' : 'English');",
      'export const F = () => <option value="en">Türkçe</option>;',
      "export const G = () => <option value={'tr'}>Türkçe</option>;",
      'export const H = () => <option value="tr">{\'Türkçe\'}</option>;',
      "export const I = () => <Item value={'tr'} label={'Türkçe'} />;",
    ];
    expect(linesOf('src/a.tsx', source)).toEqual([4, 5, 6]);
  });

  it('shows a character reference past the last code point as written instead of failing', () => {
    expect(linesOf('src/a.tsx', ['export const A = () => <p>&#9999999; &#x110000; Şifre</p>;'])).toEqual([1]);
  });
});
