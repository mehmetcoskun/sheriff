import { describe, expect, it } from 'vitest';
import { commentFindings } from '#src/steps/structure/comments';
import { parse } from './fixture';

describe('commentFindings', () => {
  it('does not treat a comment opener inside a string as a comment', () => {
    const source = parse('src/glob.ts', ["export const pattern = 'src/*';", "export const other = '/* ve bu için */';"]);
    expect(commentFindings(source)).toEqual([]);
  });

  it('fails a multi-line block comment', () => {
    const source = parse('src/a.ts', ['/*', ' * Explains things.', ' */', 'export const a = 1;']);
    expect(commentFindings(source)).toEqual([{ file: 'src/a.ts', line: 1, column: 1, text: 'çok satırlı yorum yerine kısa tek satır yazılmalı' }]);
  });

  it('fails a multi-line JSX comment', () => {
    const source = parse('src/view.tsx', ['export const View = () => (', '  <div>', '    {/* first line', '        second line */}', '  </div>', ');']);
    expect(commentFindings(source)).toEqual([{ file: 'src/view.tsx', line: 3, column: 6, text: 'çok satırlı yorum yerine kısa tek satır yazılmalı' }]);
  });

  it('fails a Turkish sentence comment', () => {
    const source = parse('src/a.ts', ['// Bu değer sepet için hesaplanır', 'export const a = 1;']);
    expect(commentFindings(source)).toEqual([{ file: 'src/a.ts', line: 1, column: 1, text: 'yorum İngilizce olmalı' }]);
  });

  it('passes an English comment that quotes Turkish screen text', () => {
    const source = parse('src/a.ts', ["// The button reads 'bu ve şu için' so the cashier knows it's final", 'export const a = 1;']);
    expect(commentFindings(source)).toEqual([]);
  });

  it('passes a single-line block comment in English', () => {
    const source = parse('src/a.ts', ['/* Keeps the cache warm. */', 'export const a = 1;']);
    expect(commentFindings(source)).toEqual([]);
  });

  it('reads consecutive line comments as one multi-line comment, but not ones split by code', () => {
    const grouped = parse('src/a.ts', ['// Keeps the cache warm', '', '// so the first request is fast.', 'export const a = 1;']);
    expect(commentFindings(grouped)).toEqual([{ file: 'src/a.ts', line: 1, column: 1, text: 'çok satırlı yorum yerine kısa tek satır yazılmalı' }]);
    const split = parse('src/a.ts', ['// Keeps the cache warm.', 'export const a = 1;', '// Fast first request.', 'export const b = 2;']);
    expect(commentFindings(split)).toEqual([]);
  });

  it('fails Turkish comments without function words and passes English ones that mention kuruş', () => {
    const turkish = ['// Kullanıcı yoksa çık', '// Ödeme gecikirse tekrar dene', '// yoksa'];
    const english = [
      '// Amounts are stored in the smallest unit, kuruş or cent, so they never carry rounding errors.',
      '// A café item written instead of chosen ("İstenilen içecek").',
    ];
    const findingsOf = (lines: string[]) => lines.map((line) => commentFindings(parse('src/a.ts', [line, 'export const a = 1;'])).length);
    expect(findingsOf(turkish)).toEqual([1, 1, 1]);
    expect(findingsOf(english)).toEqual([0, 0]);
  });

  it('fails a short Turkish note on one Turkish sign, but not short English or code notes', () => {
    const findingsOf = (lines: string[]) => lines.map((line) => commentFindings(parse('src/a.ts', [line, 'export const total = 1;'])).length);
    expect(findingsOf(['// Sepet boş', '// Admin paneli için', '// Ödeme ekranı'])).toEqual([1, 1, 1]);
    expect(findingsOf(['// Sepet boş.', '// Boş', '// Güncelle...', '// Empty.', '// Done'])).toEqual([1, 1, 1, 0, 0]);
    expect(findingsOf(['// Firmadan çıkmış olanlar yoktur.', '// Returns cached tenant settings quickly'])).toEqual([1, 0]);
    expect(findingsOf(['// Cart is empty', '// Admin panel', '// See getSepetToplamı', '// Turkish İstanbul for the café'])).toEqual([0, 0, 0, 0]);
  });
});

describe('commentFindings directives', () => {
  it('fails directives at the start of a comment, but not a sentence that mentions one', () => {
    const countOf = (line: string) => commentFindings(parse('src/a.ts', [line, 'export const total = 1;'])).length;
    const directives = [
      '// eslint-disable-next-line no-console',
      '/* oxlint-disable */',
      '// @ts-expect-error',
      '/** @ts-ignore */',
      '// prettier-ignore',
      '/* jscpd:ignore-start */',
    ];
    expect(directives.map(countOf)).toEqual([1, 1, 1, 1, 1, 1]);
    expect(countOf('// We reject prettier-ignore to keep formatting consistent.')).toBe(0);
    expect(
      ['// prettier-ignored files remain as they are', '// eslint-disabled rules are listed in the README', '// @ts-ignores are banned'].map(countOf),
    ).toEqual([0, 0, 0]);
  });

  it('ignores code-like words when weighing the language', () => {
    const source = parse('src/a.ts', ['// Calls user.yoksa and sepet_toplam via getSepetToplamı', 'export const a = 1;']);
    expect(commentFindings(source)).toEqual([]);
  });

  it('fails suppression comments of every tool', () => {
    const suppressions = [
      '// oxlint-disable-next-line no-console',
      '// eslint-disable-line',
      '// prettier-ignore',
      '/* jscpd:ignore-start */',
      '// @ts-ignore',
      '// @ts-expect-error wrong type',
      '// @ts-nocheck',
      '/// @ts-ignore',
      '/// @ts-nocheck',
    ];
    const counts = suppressions.map((line) => commentFindings(parse('src/a.ts', [line, 'export const a = 1;'])).map((finding) => finding.text));
    expect(counts).toEqual(suppressions.map(() => ['bastırma yorumu yasak; kodu kurala uydur']));
  });
});

describe('commentFindings apostrophes', () => {
  const textsOf = (line: string): string[] => commentFindings(parse('src/a.ts', [line, 'export const a = 1;'])).map((finding) => finding.text);

  it("keeps a Turkish suffix after an apostrophe with its word, so `Tailwind'in` is not the English `in`", () => {
    expect(textsOf('// "#121926" → "18 25 38": Tailwind\'in `rgb(var(--x) / alfa)` biçimi.')).toEqual(['yorum İngilizce olmalı']);
    expect(textsOf("// API’de bu alan için Nest'e bağlanırız")).toEqual(['yorum İngilizce olmalı']);
  });

  it('reads a Turkish case ending after an apostrophe as a Turkish sign, as it was before the word was joined', () => {
    for (const line of ["// API'de hata", "// Prisma'da sorgu", "// SSR'da render", "// cookie'de token"])
      expect(textsOf(line)).toEqual(['yorum İngilizce olmalı']);
    expect(textsOf("// Don't change Tailwind's settings.")).toEqual([]);
    expect(textsOf('// A de facto list: a, e, i and u')).toEqual([]);
  });

  it("passes English with possessives and contractions: Nest's, the user's, don't", () => {
    expect(textsOf("// Nest's injector builds the user's service, so we don't create it here")).toEqual([]);
    expect(textsOf("// Read the user's 'tr' locale from the header")).toEqual([]);
  });
});

describe('comment language edge cases', () => {
  const isRed = (line: string): boolean => commentFindings(parse('src/a.ts', [line, 'export const total = 1;'])).length > 0;

  it('reads no Turkish in links, locale codes or words Turkish shares with English and code', () => {
    for (const line of [
      '// see https://developer.mozilla.org/en-US/docs/Web/API/fetch',
      '// Supported: en, de, fr',
      '// Var-style binding',
      '// Locales en-US and de-DE only',
      '// var hoisting quirk',
      "// Hawai'i and Shi'a are names",
      '// see https://example.com/bu-ve-su-icin-yapilir for details',
      '// www.example.com/en-fazla-kabul',
    ])
      expect([line, isRed(line)]).toEqual([line, false]);
  });

  it('still reads Turkish when a weak word stands beside a real sign, and reads more apostrophe endings', () => {
    for (const line of [
      '// Burada bir değer var',
      "// API'leri listeler",
      "// DTO'su eksik",
      "// API'sinden gelen yanıt",
      "// TypeScript'in sürümü",
      "// iOS'ta çalışır",
      '// Bkz. https://example.com/en adresi, oradaki örneği kullan',
    ])
      expect([line, isRed(line)]).toEqual([line, true]);
  });
});

describe('comment language: plain Turkish with a weak word', () => {
  const isRed = (line: string): boolean => commentFindings(parse('src/a.ts', [line, 'export const total = 1;'])).length > 0;

  it('reads a weak word beside an unaccented Turkish body as Turkish when no English function word is there', () => {
    for (const line of [
      '// Expo tek istekte en fazla 100 bildirim kabul eder.',
      '// Listede tek tek sorulacak en fazla bilinmeyen gizli kimlik.',
      '// Yeni mesajda en alta inilir.',
    ])
      expect([line, isRed(line)]).toEqual([line, true]);
  });

  it.each([
    ['fazla', '// en fazla 3 deneme'],
    ['kabul', '// bos deger de kabul'],
    ['eder', '// sunucu de log eder'],
    ['olur', '// en kolay yol olur'],
    ['burada', '// burada sayac var'],
    ['orada', '// orada sayac var'],
    ['tek', '// tek sayac var'],
    ['yeni', '// yeni sayac var'],
    ['alta', '// en alta kaydir'],
    ['-ilir', '// en son verilir'],
    ['-ulur', '// en son kurulur'],
    ['-acak', '// en son yapacak'],
    ['-ecek', '// en son gelecek'],
    ['-meyen', '// en son gelmeyen'],
    ['-mayan', '// en son yapmayan'],
  ])('reads the body %s beside a weak word as Turkish', (_body, line) => {
    expect(isRed(line)).toBe(true);
  });

  it('still reads English with a weak word and no Turkish body as English', () => {
    for (const line of ['// var hoisting quirk', '// Hoist var declarations', '// Supported: en, de, fr', '// Max retries per batch: en route'])
      expect([line, isRed(line)]).toEqual([line, false]);
  });
});

describe('comment language: endings after an acronym and stacked endings', () => {
  const isRed = (line: string): boolean => commentFindings(parse('src/a.ts', [line, 'export const total = 1;'])).length > 0;

  it('reads a Turkish ending after an all-caps name and a stacked ending as Turkish', () => {
    for (const line of ["// UI'ı yeniler", "// AI'a sorulur", "// CI'a gönderilir", "// DM lead'lerinde form yoktur", "// Panel'ındaki ayar"])
      expect([line, isRed(line)]).toEqual([line, true]);
  });

  it("still reads a vowel joined to a vowel after an ordinary name as no ending (Hawai'i)", () => {
    expect(isRed("// Hawai'i and Shi'a are names")).toBe(false);
  });
});
