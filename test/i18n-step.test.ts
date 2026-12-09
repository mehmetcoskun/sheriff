import { i18nStep } from '#src/steps/i18n/i18n-step';
import { describe, expect, it } from 'vitest';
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
    expect(await i18nStep.run(makeApp(dir, { localesDir: 'src/locales' }), dir)).toEqual([]);
  });

  it('reports missing and unused keys', async () => {
    const dir = await makeProject({
      'src/locales/tr/cart.json': JSON.stringify({ title: 'Sepet', stale: 'Eski' }),
      'src/cart.ts': "export const a = [t('cart.title'), t('cart.missing')];",
    });
    expect(await i18nStep.run(makeApp(dir, { localesDir: 'src/locales' }), dir)).toEqual([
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
    expect(await i18nStep.run(makeApp(dir, { localesDir: 'src/locales' }), dir)).toEqual([{ file: 'tr', text: 'çevirisi eksik: cancel' }]);
  });

  it('does not read a key from a comment', async () => {
    const dir = await makeProject({
      'src/locales/en.json': JSON.stringify({ pay: 'Pay' }),
      'src/pay.ts': "// t('pay')\nexport const a = 1;",
    });
    expect(await i18nStep.run(makeApp(dir, { localesDir: 'src/locales' }), dir)).toEqual([{ file: '', text: 'kullanılmayan çeviri: pay' }]);
  });
});
