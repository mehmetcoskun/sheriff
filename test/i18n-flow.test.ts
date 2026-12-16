import { describe, expect, it } from 'vitest';
import { runI18n as run } from './i18n-fixture';

describe('i18nStep key flow by binding (review 7)', () => {
  it('reads a name where it is declared, not any same-named constant of the file', async () => {
    const source = ["export function show() { const key = 'yes'; return t(key); }", "export function hide() { const key = 'ghost'; return key; }"].join('\n');
    expect(await run({ 'src/locales/tr.json': JSON.stringify({ yes: 'Evet' }), 'src/a.ts': source })).toEqual([]);
  });

  it('follows an import to the module it names, not another file exporting the same name', async () => {
    expect(
      await run({
        'src/locales/tr.json': JSON.stringify({ yes: 'Evet' }),
        'src/a.ts': "export const KEY = 'yes';",
        'src/b.ts': "export const KEY = 'ghost';",
        'src/c.ts': "import { KEY } from './a';\nexport const text = t(KEY);",
        'src/d.ts': "import { KEY as OTHER } from './b';\nexport const plain = OTHER;",
      }),
    ).toEqual([]);
  });

  it('keeps two callbacks with the same parameter name apart', async () => {
    const source = [
      "const FIRST = ['first.a'];",
      "const SECOND = ['second.b'];",
      'export const a = FIRST.map((item) => t(item));',
      'export const b = SECOND.map((item) => item.length);',
    ].join('\n');
    expect(await run({ 'src/locales/tr.json': JSON.stringify({ first: { a: 'A' }, second: { b: 'B' } }), 'src/a.ts': source })).toEqual([
      { file: 'src/locales/tr.json', line: 1, text: 'kullanılmayan çeviri: second.b' },
    ]);
  });

  it('reads only the entry a constant index names', async () => {
    const source = "const labels = { a: 'yes', b: 'ghost' };\nexport const text = t(labels['a']);";
    expect(await run({ 'src/locales/tr.json': JSON.stringify({ yes: 'Evet' }), 'src/a.ts': source })).toEqual([]);
  });

  it('opens every entry for an index known only at run time', async () => {
    const source = "const labels = { a: 'yes', b: 'ghost' };\nexport const text = (state: 'a' | 'b') => t(labels[state]);";
    expect(await run({ 'src/locales/tr.json': JSON.stringify({ yes: 'Evet' }), 'src/a.ts': source })).toEqual([
      { file: 'src/a.ts', line: 2, text: 'çeviri dosyasında yok: ghost' },
    ]);
  });
});

describe('i18nStep keys through helpers (review 7)', () => {
  it('follows keys into a helper that is handed t, or a wrapper of it, as a parameter', async () => {
    const helper = [
      'type Translate = (key: string) => string;',
      'export function show(t: Translate, key: string) { return t(key); }',
      'export function label(translate: Translate) { return inner(translate); }',
      "function inner(say: Translate) { return say('helper.inner'); }",
    ].join('\n');
    const page = [
      "import { label, show } from './helper';",
      "export const a = show(t, 'helper.arg');",
      'const wrap = (key: string) => t(key);',
      'export const b = label(wrap);',
    ].join('\n');
    const messages = { helper: { arg: 'A', inner: 'B' } };
    expect(await run({ 'src/locales/tr.json': JSON.stringify(messages), 'src/helper.ts': helper, 'src/page.ts': page })).toEqual([]);
  });

  it('follows props through a rest object and a spread, and lists built with filter, map and flatMap', async () => {
    const nav = "export const NAV = [{ labelKey: 'nav.home' }, { children: [{ labelKey: 'nav.deep' }] }];";
    const group = [
      "import { NAV } from './nav';",
      'const Item = ({ item }: { item: { labelKey: string } }) => <a>{t(item.labelKey)}</a>;',
      'const Inner = ({ items }: { items: { labelKey: string }[] }) => items.map((item) => <Item item={item} />);',
      'const Outer = ({ isOpen, ...props }: { isOpen: boolean; items: { labelKey: string }[] }) => (isOpen ? <Inner {...props} /> : null);',
      "const ALL = NAV.flatMap((entry) => ('children' in entry ? entry.children : [entry]));",
      'export const View = () => <Outer isOpen items={ALL.filter(Boolean)} />;',
    ].join('\n');
    const messages = { nav: { home: 'Ana', deep: 'Alt', spare: 'Boş' } };
    expect(await run({ 'src/locales/tr.json': JSON.stringify(messages), 'src/nav.ts': nav, 'src/group.tsx': group })).toEqual([
      { file: 'src/locales/tr.json', line: 1, text: 'kullanılmayan çeviri: nav.spare' },
    ]);
  });
});

describe('i18nStep prefixes (review 7)', () => {
  it('prefixes keys with the namespace and keyPrefix of useTranslation, and reads ns:key', async () => {
    const source = [
      "import { useTranslation } from 'react-i18next';",
      'export function Cart() {',
      "  const { t } = useTranslation('cart', { keyPrefix: 'list' });",
      "  return [t('title'), t('pay:submit')];",
      '}',
    ].join('\n');
    const files = { 'src/locales/tr/cart.json': JSON.stringify({ list: { title: 'Liste' } }), 'src/locales/tr/pay.json': JSON.stringify({ submit: 'Öde' }) };
    expect(await run({ ...files, 'src/cart.tsx': source })).toEqual([]);
  });

  it('takes a template as a key prefix only when it reaches t()', async () => {
    const source = 'export const log = (value: string) => `status.${value}`;\nexport const shown = (value: string) => t(`state.${value}`);';
    const messages = { status: { on: 'Açık' }, state: { on: 'Açık' } };
    expect(await run({ 'src/locales/tr.json': JSON.stringify(messages), 'src/a.ts': source })).toEqual([
      { file: 'src/locales/tr.json', line: 1, text: 'kullanılmayan çeviri: status.on' },
    ]);
  });
});

describe('i18nStep partly traced keys (review 8)', () => {
  it('counts the traced branch and still shows the call when another branch cannot be traced', async () => {
    const source = "export const label = (isOn: boolean, value: string) => t(isOn ? 'items' : value);";
    expect(await run({ 'src/locales/tr.json': JSON.stringify({ items: 'Öğeler' }), 'src/a.ts': source })).toEqual({
      findings: [],
      notes: [{ file: 'src/a.ts', line: 1, text: 'çeviri anahtarının bir kolu statik izlenemiyor; o kol denetlenemedi' }],
    });
  });

  it('still reports a missing key beside a call it cannot follow, but no key as unused (R11.3)', async () => {
    const source = "export const label = (value: string) => [t('menu.ghost'), t(value)];";
    expect(await run({ 'src/locales/tr.json': JSON.stringify({ menu: { open: 'Aç', close: 'Kapat' } }), 'src/a.ts': source })).toEqual({
      findings: [{ file: 'src/a.ts', line: 1, text: 'çeviri dosyasında yok: menu.ghost' }],
      notes: [
        { file: 'src/a.ts', line: 1, text: 'çeviri anahtarı statik izlenemiyor; denetlenemedi' },
        { file: '', text: '2 anahtarın kullanılmadığı kanıtlanamadı: statik izlenemeyen çeviri çağrısı var' },
      ],
    });
  });
});

describe('i18nStep translate functions under other names (review 8)', () => {
  it('follows a renamed t with its namespace and keyPrefix, an alias of i18n.t, and the ns option and Trans ns', async () => {
    const source = [
      "import { useTranslation } from 'react-i18next';",
      'export function Page() {',
      "  const { t: other } = useTranslation('common', { keyPrefix: 'kp' });",
      '  const { t: plain } = useTranslation();',
      '  const say = i18n.t;',
      "  return [other('inner'), plain('common:ns.key'), say('top'), plain('items', { ns: 'cart' }), <Trans ns=\"cart\" i18nKey=\"title\" />];",
      '}',
    ].join('\n');
    const messages = { common: JSON.stringify({ kp: { inner: 'A' }, ns: { key: 'B' } }), cart: JSON.stringify({ items: 'C', title: 'D' }) };
    const files = {
      'src/locales/tr/common.json': messages.common,
      'src/locales/tr/cart.json': messages.cart,
      'src/locales/tr/index.json': JSON.stringify({ top: 'E', items: 'F' }),
    };
    expect(await run({ ...files, 'src/page.tsx': source })).toEqual([{ file: 'src/locales/tr/index.json', line: 1, text: 'kullanılmayan çeviri: items' }]);
  });
});
