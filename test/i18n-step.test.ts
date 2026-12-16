import { describe, expect, it } from 'vitest';
import { i18nStep } from '#src/steps/i18n/i18n-step';
import { makeApp, makeProject } from './fixture';

const SCREEN_SOURCE = [
  "export const title = t('cart.title');",
  "export const items = (count: number) => t('cart.items', { count });",
  'export const status = (value: string) => t(`cart.status.${value}`);',
  "export const tab = 'cart.tabs.open';",
].join('\n');

describe('i18nStep', () => {
  it('passes per-screen files with plural, dynamic and literal keys', async () => {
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
      { file: '', text: 'çeviri dosyasında yok: cart.missing' },
      { file: '', text: 'kullanılmayan çeviri: cart.stale' },
    ]);
  });

  it('requires every language file to hold the same keys', async () => {
    const dir = await makeProject({
      'src/locales/en.json': JSON.stringify({ pay: 'Pay', cancel: 'Cancel' }),
      'src/locales/tr.json': JSON.stringify({ pay: 'Öde' }),
      'src/pay.ts': "export const a = [t('pay'), t('cancel')];",
    });
    expect(await i18nStep.run(makeApp(dir, { localesDirs: ['src/locales'] }), dir)).toEqual([{ file: 'tr', text: 'çevirisi eksik: cancel' }]);
  });

  it('does not read a key from a comment', async () => {
    const dir = await makeProject({
      'src/locales/en.json': JSON.stringify({ pay: 'Pay' }),
      'src/pay.ts': "// t('pay')\nexport const a = 1;",
    });
    expect(await i18nStep.run(makeApp(dir, { localesDirs: ['src/locales'] }), dir)).toEqual([{ file: '', text: 'kullanılmayan çeviri: pay' }]);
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
    expect(await i18nStep.run(app, dir)).toEqual([{ file: 'en', text: 'çevirisi eksik: cart.title' }]);
  });

  it('fails a translation file it cannot read without running it', async () => {
    const dir = await makeProject({
      'src/locales/tr.ts': 'export default { title: build() };',
      'src/a.ts': "export const a = t('title');",
    });
    expect(await i18nStep.run(makeApp(dir, { localesDirs: ['src/locales'] }), dir)).toEqual([
      { file: 'src/locales/tr.ts', text: 'çeviri dosyası statik okunamıyor: CallExpression statik bir metin değil' },
      { file: '', text: 'çeviri dosyasında yok: title' },
    ]);
  });
});
