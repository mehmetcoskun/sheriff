import { describe, expect, it } from 'vitest';
import { runI18n as run } from './i18n-fixture';

describe('i18nStep translation files (review 7)', () => {
  it('fails a JSON file it cannot parse', async () => {
    expect(await run({ 'src/locales/tr.json': '{bad', 'src/a.ts': 'export const a = 1;' })).toEqual([
      { file: 'src/locales/tr.json', text: expect.stringMatching(/^çeviri dosyası ayrıştırılamıyor: /) },
    ]);
  });

  it('fails a script that takes its messages from outside the translation files', async () => {
    const files = { 'src/elsewhere.ts': "export default { yes: 'Evet' };", 'src/a.ts': "export const a = t('yes');" };
    expect(await run({ ...files, 'src/locales/tr.ts': "import obj from '../elsewhere';\nexport default obj;" })).toEqual([
      { file: 'src/locales/tr.ts', text: 'çeviri dosyası statik okunamıyor: default export başka modülden geliyor (../elsewhere)' },
      { file: 'src/a.ts', line: 1, text: 'çeviri dosyasında yok: yes' },
    ]);
  });

  it('reads a language folder’s index as the language root, not as an index screen', async () => {
    const files = { 'src/locales/tr/index.ts': "import cart from './cart.json';\nexport default { cart, yes: 'Evet' };" };
    const used = "export const a = [t('yes'), t('cart.title')];";
    expect(await run({ ...files, 'src/locales/tr/cart.json': JSON.stringify({ title: 'Sepet' }), 'src/a.ts': used })).toEqual([]);
  });

  it('leaves a helper module beside the language files out, but not a language file without a default export', async () => {
    const files = {
      'src/locales/load.ts': 'export const load = (language: string) => import(`./${language}.json`);',
      'src/a.ts': "export const a = t('yes');",
    };
    expect(await run({ ...files, 'src/locales/tr.json': JSON.stringify({ yes: 'Evet' }) })).toEqual([]);
    expect(
      await run({ ...files, 'src/locales/tr.json': JSON.stringify({ yes: 'Evet' }), 'src/locales/en_US.ts': "export const en = { yes: 'Yes' };" }),
    ).toEqual([{ file: 'src/locales/en_US.ts', text: 'çeviri dosyası statik okunamıyor: default export yok' }]);
  });
});

describe('i18nStep finding places (R5.3)', () => {
  it('shows an unused key on its line in the translation file and a missing key where it is used', async () => {
    const json = JSON.stringify({ cart: { title: 'Sepet', stale: 'Eski' } }, null, 2);
    const script = ['export default {', "  pay: 'Öde',", "  spare: 'Boş',", '};'].join('\n');
    const used = ['export const a = [', "  t('cart.title'),", "  t('extra.pay'),", "  t('cart.ghost'),", '];'].join('\n');
    const dir = { 'src/locales/tr/index.json': json, 'src/locales/tr/extra.ts': script, 'src/a.ts': used };
    expect(await run(dir)).toEqual([
      { file: 'src/a.ts', line: 4, text: 'çeviri dosyasında yok: cart.ghost' },
      { file: 'src/locales/tr/extra.ts', line: 3, text: 'kullanılmayan çeviri: extra.spare' },
      { file: 'src/locales/tr/index.json', line: 4, text: 'kullanılmayan çeviri: cart.stale' },
    ]);
  });
});
