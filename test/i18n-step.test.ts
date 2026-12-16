import { describe, expect, it } from 'vitest';
import { i18nStep } from '#src/steps/i18n/i18n-step';
import { makeApp, makeProject } from './fixture';

const SCREEN_SOURCE = [
  "export const title = t('cart.title');",
  "export const items = (count: number) => t('cart.items', { count });",
  'export const status = (value: string) => t(`cart.status.${value}`);',
  "const TABS = ['cart.tabs.open'] as const;",
  'export const tabs = TABS.map((tab) => t(tab));',
].join('\n');

describe('i18nStep', () => {
  it('passes per-screen files with plural, dynamic and traced constant keys', async () => {
    const dir = await makeProject({
      'src/locales/tr/cart.json': JSON.stringify({
        title: 'Sepet',
        items_one: '{{count}} ürün',
        items_other: '{{count}} ürün',
        status: { open: 'Açık' },
        tabs: { open: 'Açık' },
      }),
      'src/cart.ts': SCREEN_SOURCE,
    });
    expect(await i18nStep.run(makeApp(dir, { localesDirs: ['src/locales'] }), dir)).toEqual([]);
  });

  it('reports missing and unused keys', async () => {
    const dir = await makeProject({
      'src/locales/tr/cart.json': JSON.stringify({ title: 'Sepet', stale: 'Eski' }),
      'src/cart.ts': "export const a = [t('cart.title'), t('cart.missing')];",
    });
    expect(await i18nStep.run(makeApp(dir, { localesDirs: ['src/locales'] }), dir)).toEqual([
      { file: 'src/cart.ts', line: 1, text: 'çeviri dosyasında yok: cart.missing' },
      { file: 'src/locales/tr/cart.json', line: 1, text: 'kullanılmayan çeviri: cart.stale' },
    ]);
  });

  it('requires every language file to hold the same keys', async () => {
    const dir = await makeProject({
      'src/locales/en.json': JSON.stringify({ pay: 'Pay', cancel: 'Cancel' }),
      'src/locales/tr.json': JSON.stringify({ pay: 'Öde' }),
      'src/pay.ts': "export const a = [t('pay'), t('cancel')];",
    });
    expect(await i18nStep.run(makeApp(dir, { localesDirs: ['src/locales'] }), dir)).toEqual([
      { file: 'src/locales/en.json', line: 1, text: 'tr çevirisi eksik: cancel' },
    ]);
  });

  it('does not read a key from a comment', async () => {
    const dir = await makeProject({
      'src/locales/en.json': JSON.stringify({ pay: 'Pay' }),
      'src/pay.ts': "// t('pay')\nexport const a = 1;",
    });
    expect(await i18nStep.run(makeApp(dir, { localesDirs: ['src/locales'] }), dir)).toEqual([
      { file: 'src/locales/en.json', line: 1, text: 'kullanılmayan çeviri: pay' },
    ]);
  });
});

describe('i18nStep translation files (R1.12)', () => {
  it('reads every locales folder and TypeScript translation files, skipping gathering index files and tests', async () => {
    const dir = await makeProject({
      'src/locales/tr/index.ts': "import cart from './cart.json';\nexport default { cart };",
      'src/locales/tr/cart.json': JSON.stringify({ title: 'Sepet' }),
      'src/locales/locales.test.ts': "it('x', () => {});",
      'src/features/pay/locales/tr.ts': "const tr = { pay: { title: 'Öde' } };\nexport default tr;",
      'src/features/pay/locales/en.ts': "export default { pay: { title: 'Pay' } };",
      'src/cart.ts': "export const a = [t('cart.title'), t('pay.title')];",
    });
    const app = makeApp(dir, { localesDirs: ['src/features/pay/locales', 'src/locales'] });
    expect(await i18nStep.run(app, dir)).toEqual([{ file: 'src/locales/tr/cart.json', line: 1, text: 'en çevirisi eksik: cart.title' }]);
  });

  it('fails a translation file it cannot read without running it', async () => {
    const dir = await makeProject({
      'src/locales/tr.ts': 'export default { title: build() };',
      'src/a.ts': "export const a = t('title');",
    });
    expect(await i18nStep.run(makeApp(dir, { localesDirs: ['src/locales'] }), dir)).toEqual([
      { file: 'src/locales/tr.ts', text: 'çeviri dosyası statik okunamıyor: CallExpression statik bir metin değil' },
      { file: 'src/a.ts', line: 1, text: 'çeviri dosyasında yok: title' },
    ]);
  });
});

describe('i18nStep key usages (2.15)', () => {
  it('counts only keys that reach t() or i18nKey: literals elsewhere are text', async () => {
    const source = [
      "export const text = 'menu.open';",
      "const LABELS = { open: 'menu.label.open', closed: 'menu.label.closed' } as const;",
      'export const label = (state: keyof typeof LABELS) => t(LABELS[state]);',
      "const ITEMS = [{ title: 'menu.items.first' }];",
      'export const items = ITEMS.map((item) => t(item.title));',
      "export const choice = (isNew: boolean) => t(isNew ? 'menu.new' : 'menu.old');",
      "const KEY = 'menu.key';",
      'export const view = <Trans i18nKey={KEY} />;',
    ].join('\n');
    const messages = {
      menu: { open: 'Aç', label: { open: 'Açık', closed: 'Kapalı' }, items: { first: 'İlk' }, new: 'Yeni', old: 'Eski', key: 'Anahtar' },
    };
    const dir = await makeProject({ 'src/locales/tr.json': JSON.stringify(messages), 'src/menu.tsx': source });
    expect(await i18nStep.run(makeApp(dir, { localesDirs: ['src/locales'] }), dir)).toEqual([
      { file: 'src/locales/tr.json', line: 1, text: 'kullanılmayan çeviri: menu.open' },
    ]);
  });

  it('stops at constants that refer to each other', async () => {
    const source = ['const first = second;', 'const second = first;', 'export const text = t(first);'].join('\n');
    const dir = await makeProject({ 'src/locales/tr.json': JSON.stringify({ a: 'A' }), 'src/a.ts': source });
    expect(await i18nStep.run(makeApp(dir, { localesDirs: ['src/locales'] }), dir)).toEqual({
      findings: [],
      notes: [
        { file: 'src/a.ts', line: 3, text: 'çeviri anahtarı statik izlenemiyor; denetlenemedi' },
        { file: '', text: '1 anahtarın kullanılmadığı kanıtlanamadı: statik izlenemeyen çeviri çağrısı var' },
      ],
    });
  });

  it('follows a key through a parameter, an imported constant and only the property t() reads', async () => {
    const dir = await makeProject({
      'src/locales/tr.json': JSON.stringify({ toast: { failed: 'Olmadı' }, plan: { trial: 'Deneme' }, nav: { home: 'Ana' } }),
      'src/save.ts': "function save(failureKey: string) { return t(failureKey); }\nexport const run = () => save('toast.failed');",
      'src/plan-keys.ts': "export const PLAN_KEY = { trial: 'plan.trial' } as const;",
      'src/plan.ts': "import { PLAN_KEY } from './plan-keys';\nexport const label = (plan: 'trial') => t(PLAN_KEY[plan]);",
      'src/tabs.ts': "const TABS = [{ label: 'nav.home', icon: 'house' }];\nexport const tabs = TABS.map((tab) => t(tab.label));",
    });
    expect(await i18nStep.run(makeApp(dir, { localesDirs: ['src/locales'] }), dir)).toEqual([]);
  });

  it('follows a field to the data a component or a function is given, and shows a call it cannot follow', async () => {
    const dir = await makeProject({
      'src/locales/tr.json': JSON.stringify({ nav: { home: 'Ana' }, status: { on: 'Açık' }, label: { other: 'Diğer' } }),
      'src/nav.ts': "export const NAV = [{ to: '/', labelKey: 'nav.home' }, { to: '/x', labelKey: 'nav.ghost' }];",
      'src/link.tsx': 'export const NavLink = ({ item }: { item: { labelKey: string } }) => <a>{t(item.labelKey)}</a>;',
      'src/menu.tsx': "import { NAV } from './nav';\nimport { NavLink } from './link';\nexport const Menu = () => NAV.map((item) => <NavLink item={item} />);",
      'src/tone.ts': "export function tone() { return { key: 'status.on' }; }\nexport const shown = () => t(tone().key);",
      'src/other.ts': "const unrelated = { labelKey: 'label.other' };\nexport const read = (entry: { labelKey: string }) => t(entry.labelKey);",
    });
    expect(await i18nStep.run(makeApp(dir, { localesDirs: ['src/locales'] }), dir)).toEqual({
      findings: [{ file: 'src/link.tsx', line: 1, text: 'çeviri dosyasında yok: nav.ghost' }],
      notes: [
        { file: 'src/other.ts', line: 2, text: 'çeviri anahtarı statik izlenemiyor; denetlenemedi' },
        { file: '', text: '1 anahtarın kullanılmadığı kanıtlanamadı: statik izlenemeyen çeviri çağrısı var' },
      ],
    });
  });

  it('leaves a translation file sheriff.json ignores out, like every other step does', async () => {
    const dir = await makeProject({
      'src/locales/tr.json': JSON.stringify({ title: 'Başlık' }),
      'src/locales/old/tr.json': JSON.stringify({ stale: 'Eski' }),
      'src/page.ts': "export const title = t('title');",
    });
    const app = makeApp(dir, { localesDirs: ['src/locales'], ignore: ['src/locales/old/**'] });
    expect(await i18nStep.run(app, dir)).toEqual([]);
  });
});

describe('i18nStep plural forms (2.15)', () => {
  const run = async (files: Record<string, string>): Promise<unknown> => {
    const dir = await makeProject(files);
    return i18nStep.run(makeApp(dir, { localesDirs: ['src/locales'] }), dir);
  };

  it('compares languages by base key and asks a counted key for every form its language has', async () => {
    const files = {
      'src/locales/en.json': JSON.stringify({ items_one: 'item', items_other: 'items', title: 'Title' }),
      'src/locales/ru.json': JSON.stringify({ items_one: 'a', items_few: 'b', items_other: 'd', title: 'T' }),
      'src/locales/ja.json': JSON.stringify({ items: 'x', title: 'T' }),
      'src/page.ts': "export const page = (count: number) => [t('items', { count }), t('title')];",
    };
    expect(await run(files)).toEqual([
      { file: 'src/page.ts', line: 1, text: 'ja çoğul biçimi eksik: items (_other)' },
      { file: 'src/page.ts', line: 1, text: 'ru çoğul biçimi eksik: items (_many)' },
    ]);
  });

  it('takes the full key first, so a key ending in a plural word is its own key', async () => {
    const files = {
      'src/locales/en.json': JSON.stringify({ reason_other: 'Other reason', status: 'Status' }),
      'src/page.ts': "export const page = () => [t('reason_other'), t('status', { count: 2 })];",
    };
    expect(await run(files)).toEqual([{ file: 'src/page.ts', line: 1, text: 'en çoğul biçimi eksik: status (_one, _other)' }]);
  });
});
