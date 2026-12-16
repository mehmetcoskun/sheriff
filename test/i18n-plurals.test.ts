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

describe('i18nStep plural forms per language and through options', () => {
  const ENGLISH_FORMS = JSON.stringify({ items_one: 'One', items_other: 'Many' });

  it('checks a call without a count in every language: Turkish plain `items` does not cover English', async () => {
    const files = {
      'src/locales/en.json': ENGLISH_FORMS,
      'src/locales/tr.json': JSON.stringify({ items: 'Ürün' }),
      'src/page.ts': "export const plain = () => t('items');\nexport const counted = (count: number) => t('items', { count });",
    };
    expect(await run(files)).toEqual([{ file: 'src/page.ts', line: 1, text: 'en çevirisinde yok: items (sayısız çağrı düz anahtarı okur)' }]);
  });

  it('follows options through a constant and a spread', async () => {
    const english = { 'src/locales/en.json': JSON.stringify({ items: 'x' }) };
    const constant = "const opts = { count: 2 };\nexport const page = () => t('items', opts);";
    const spread = "const base = { count: 2 };\nexport const page = () => t('items', { ...base, context: 'a' });";
    const expected = (line: number): unknown[] => [{ file: 'src/page.ts', line, text: 'en çoğul biçimi eksik: items (_one, _other)' }];
    expect(await run({ ...english, 'src/page.ts': constant })).toEqual(expected(2));
    expect(await run({ ...english, 'src/page.ts': spread })).toEqual(expected(2));
  });

  it('takes only a number as a count: a string or a template leaves the call plain', async () => {
    const english = { 'src/locales/en.json': ENGLISH_FORMS };
    const missing = [{ file: 'src/page.ts', line: 1, text: 'çeviri dosyasında yok: items' }];
    expect(await run({ ...english, 'src/page.ts': "export const page = () => t('items', { count: '2' });" })).toEqual(missing);
    expect(await run({ ...english, 'src/page.ts': "export const page = (n: number) => t('items', { count: `${n}` });" })).toEqual(missing);
    expect(await run({ ...english, 'src/page.ts': "export const page = (n: number) => t('items', { count: n });" })).toEqual([]);
  });

  it('takes a written count whose value cannot be followed as a count, and ends on options that flow back into themselves', async () => {
    const english = { 'src/locales/en.json': ENGLISH_FORMS };
    const member = "export const page = (run: string[]) => t('items', { count: run.length });";
    expect(await run({ ...english, 'src/page.ts': member })).toEqual([]);
    const reducer = [
      'type Contact = { count?: number; name?: string };',
      'type State = { contact: Contact };',
      'export function reducer(state: State, contact: Contact): State {',
      '  return { ...state, contact: { ...state.contact, ...contact } };',
      '}',
      'export const later = (state: State): State => reducer(reducer(state, {}), {});',
      "export const label = (state: State): string => t('items', reducer(state, { count: 2 }).contact);",
    ].join('\n');
    expect(await run({ ...english, 'src/page.ts': reducer })).toEqual([]);
  });

  it('stops following options that branch at every step and takes the count as possible', async () => {
    const levels = Array.from({ length: 30 }, (_unused, level) => level + 1);
    const chain = levels.flatMap((level) => [
      `const a${String(level)} = { ...a${String(level - 1)}, ...b${String(level - 1)} };`,
      `const b${String(level)} = { ...b${String(level - 1)}, ...a${String(level - 1)} };`,
    ]);
    const source = ['const a0 = { count: 1 };', 'const b0 = { other: 1 };', ...chain, "export const label = (): string => t('items', a30);"].join('\n');
    expect(await run({ 'src/locales/en.json': ENGLISH_FORMS, 'src/page.ts': source })).toEqual([]);
  });
});

describe('i18nStep calls that may come without a count (review 10)', () => {
  const both = {
    'src/locales/en.json': JSON.stringify({ items_one: 'One', items_other: 'Many' }),
    'src/locales/tr.json': JSON.stringify({ items: '{{count}} kayıt' }),
  };
  const missing = (line: number): { file: string; line: number; text: string } => ({
    file: 'src/page.ts',
    line,
    text: 'en çevirisinde yok: items (sayısız çağrı düz anahtarı okur)',
  });

  it('takes count: undefined, an empty options branch and a count that may be undefined for a call without a count', async () => {
    const calls = [
      "export const a = () => t('items', { count: undefined });",
      "export const b = (flag: boolean) => t('items', flag ? { count: 2 } : {});",
      "export const c = (flag: boolean) => t('items', { count: flag ? 2 : undefined });",
      "export const d = (flag: boolean) => t('items', { count: flag ? 2 : void 0 });",
    ];
    for (const call of calls) expect(await run({ ...both, 'src/page.ts': call })).toEqual([missing(1)]);
  });

  it('takes the count a later spread sets over an earlier one, and an earlier one a later spread leaves', async () => {
    expect(await run({ ...both, 'src/page.ts': "export const a = () => t('items', { count: 2, ...{ count: '2' } });" })).toEqual([missing(1)]);
    expect(await run({ ...both, 'src/page.ts': "export const a = () => t('items', { ...{ count: '2' }, count: 2 });" })).toEqual([]);
    expect(await run({ ...both, 'src/page.ts': "export const a = () => t('items', { count: 2, ...{ other: 1 } });" })).toEqual([]);
  });

  it('still checks the plural forms of the branch that has a count', async () => {
    const files = {
      'src/locales/en.json': JSON.stringify({ items: 'Items' }),
      'src/page.ts': "export const b = (flag: boolean) => t('items', flag ? { count: 2 } : {});",
    };
    expect(await run(files)).toEqual([{ file: 'src/page.ts', line: 1, text: 'en çoğul biçimi eksik: items (_one, _other)' }]);
  });

  it('keeps a count it cannot follow, such as a parameter, and one a guard narrows, a count', async () => {
    expect(await run({ ...both, 'src/page.ts': COUNTED })).toEqual([]);
    const guarded = [
      'const daysOf = (end: number): number | null => (end > 0 ? end : null);',
      'export const left = (end: number) => {',
      '  const days = daysOf(end);',
      "  return days === null ? '' : t('items', { count: days });",
      '};',
    ].join('\n');
    expect(await run({ ...both, 'src/page.ts': guarded })).toEqual([]);
  });
});

describe('i18nStep options it cannot prove (R10.0, review 13)', () => {
  const ENGLISH = { 'src/locales/en.json': JSON.stringify({ items_one: 'item', items_other: 'items' }) };
  const PLAIN = { 'src/locales/en.json': JSON.stringify({ items: 'items' }) };

  it('takes options it cannot follow as either way of asking: plain key or plural forms will do, neither is missing', async () => {
    const parameter = "export function label(opts: { count: number }) {\n  return t('items', opts);\n}";
    expect(await run({ ...ENGLISH, 'src/page.ts': parameter })).toEqual([]);
    expect(await run({ ...PLAIN, 'src/page.ts': parameter })).toEqual([]);
    expect(await run({ 'src/locales/en.json': JSON.stringify({ other: 'x' }), 'src/page.ts': parameter })).toEqual([
      { file: 'src/page.ts', line: 2, text: 'çeviri dosyasında yok: items' },
      { file: 'src/locales/en.json', line: 1, text: 'kullanılmayan çeviri: other' },
    ]);
  });

  it('counts only the winning entry: a later spread that sets the count hides an earlier undefined', async () => {
    const source = "const opts = { count: 2 };\nexport const label = () => t('items', { count: undefined, ...opts });";
    expect(await run({ ...ENGLISH, 'src/page.ts': source })).toEqual([]);
  });

  it('takes options something writes to as unknown', async () => {
    const assigned = "const opts = {};\nObject.assign(opts, { count: 2 });\nexport const label = () => t('items', opts);";
    expect(await run({ ...ENGLISH, 'src/page.ts': assigned })).toEqual([]);
    const later = "let opts = {};\nexport const set = () => { opts = { count: 2 }; };\nexport const label = () => t('items', opts);";
    expect(await run({ ...ENGLISH, 'src/page.ts': later })).toEqual([]);
  });
});

describe('i18nStep options changed through a spread or a name between (review 14)', () => {
  const ENGLISH = { 'src/locales/en.json': JSON.stringify({ items_one: 'item', items_other: 'items' }) };

  it('takes options changed in place as unknown wherever the lookup meets them', async () => {
    const spread = "const opts = {};\nObject.assign(opts, { count: 2 });\nexport const label = () => t('items', { ...opts });";
    expect(await run({ ...ENGLISH, 'src/page.ts': spread })).toEqual([]);
    const member = "const opts: { count?: number } = {};\nopts.count = 2;\nexport const label = () => t('items', { ...opts });";
    expect(await run({ ...ENGLISH, 'src/page.ts': member })).toEqual([]);
    const between = "const opts: { count?: number } = {};\nopts.count = 2;\nconst passed = opts;\nexport const label = () => t('items', passed);";
    expect(await run({ ...ENGLISH, 'src/page.ts': between })).toEqual([]);
  });

  it('still reads options nothing changes', async () => {
    const plain = "const opts = {};\nexport const label = () => t('items', { ...opts });";
    expect(await run({ ...ENGLISH, 'src/page.ts': plain })).toEqual([{ file: 'src/page.ts', line: 2, text: 'çeviri dosyasında yok: items' }]);
  });
});
