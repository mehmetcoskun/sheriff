import { describe, expect, it } from 'vitest';
import { runI18n as run } from './i18n-fixture';

const COUNTED = "export const page = (count: number) => t('items', { count });";

describe('i18nStep plural forms (R6.1)', () => {
  it('lets a language that does not inflect after a number keep the plain key, but not a partial set without it', async () => {
    const plain = { 'src/locales/tr.json': JSON.stringify({ items: '{{count}} kayıt' }), 'src/page.ts': COUNTED };
    expect(await run(plain)).toEqual([]);
    const partial = { 'src/locales/tr.json': JSON.stringify({ items_one: 'bir kayıt' }), 'src/page.ts': COUNTED };
    expect(await run(partial)).toEqual([{ file: 'src/page.ts', line: 1, text: 'tr çoğul biçimi eksik: items (_other)' }]);
    const english = { 'src/locales/en.json': JSON.stringify({ items: '{{count}} records' }), 'src/page.ts': COUNTED };
    expect(await run(english)).toEqual([{ file: 'src/page.ts', line: 1, text: 'en çoğul biçimi eksik: items (_one, _other)' }]);
  });

  it('reads the full key for a call without a count', async () => {
    const files = {
      'src/locales/en.json': JSON.stringify({ items_one: 'item', items_other: 'items' }),
      'src/page.ts': "export const page = () => t('items');",
    };
    expect(await run(files)).toEqual([{ file: 'src/page.ts', line: 1, text: 'çeviri dosyasında yok: items' }]);
  });

  it('asks an ordinal call for the ordinal forms', async () => {
    const forms = { place_ordinal_one: '1st', place_ordinal_two: '2nd', place_ordinal_few: '3rd', place_ordinal_other: 'nth' };
    const source = "export const page = (count: number) => t('place', { count, ordinal: true });";
    expect(await run({ 'src/locales/en.json': JSON.stringify(forms), 'src/page.ts': source })).toEqual([]);
    const { place_ordinal_few: few, ...rest } = forms;
    expect(few).toBe('3rd');
    expect(await run({ 'src/locales/en.json': JSON.stringify(rest), 'src/page.ts': source })).toEqual([
      { file: 'src/page.ts', line: 1, text: 'en çoğul biçimi eksik: place (_ordinal_few)' },
    ]);
  });

  it('takes a count on Trans as a counted call', async () => {
    const files = {
      'src/locales/en.json': JSON.stringify({ items: 'x' }),
      'src/page.tsx': 'export const Page = ({ n }: { n: number }) => <Trans i18nKey="items" count={n} />;',
    };
    expect(await run(files)).toEqual([{ file: 'src/page.tsx', line: 1, text: 'en çoğul biçimi eksik: items (_one, _other)' }]);
  });
});

describe('i18nStep language tags (review 8)', () => {
  it('reads en_US as en-US and reports a file name that is no language tag', async () => {
    const files = {
      'src/locales/en_US.json': JSON.stringify({ items_one: 'item', items_other: 'items' }),
      'src/locales/not a tag.json': JSON.stringify({ items: 'x' }),
      'src/page.ts': COUNTED,
    };
    expect(await run(files)).toEqual([{ file: 'src/locales/not a tag.json', text: 'çeviri dosyasının adı geçerli bir dil etiketi değil: not a tag' }]);
  });
});
