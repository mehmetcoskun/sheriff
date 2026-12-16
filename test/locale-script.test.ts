import { describe, expect, it } from 'vitest';
import { scriptMessages } from '#src/steps/i18n/locale-script';

const read = (lines: string[]): ReturnType<typeof scriptMessages> => scriptMessages('src/locales/tr.ts', lines.join('\n'));

describe('scriptMessages', () => {
  it('reads a default-exported object through same-file constants, spreads, nesting and as const', () => {
    const lines = [
      'const apiErrors: Record<string, string> = {};',
      "const shared = { ok: 'Tamam' } as const;",
      "const tr = { nav: { home: 'Ana sayfa' }, ...shared, apiErrors, title: `Başlık`, [dynamicKey]: 'x' };",
      'export default tr;',
      'export type Translations = typeof tr;',
    ];
    expect(read(lines)).toEqual({ messages: { nav: { home: 'Ana sayfa' }, ok: 'Tamam', apiErrors: {}, title: 'Başlık' } });
    expect(read(["export default { a: 'A' } satisfies Record<string, string>;"])).toEqual({ messages: { a: 'A' } });
  });

  it('takes a file that only gathers imported files, or holds types only, as no key source', () => {
    const gathering = ["import account from './account.json';", "import auth from './auth.json';", 'export default { account, auth };'];
    expect(read(gathering)).toEqual({ isGathering: true });
    expect(read(["export type Keys = 'a' | 'b';", "export { default } from './tr.json';"])).toEqual({ isGathering: true });
  });

  it('says why a file cannot be read statically instead of passing it', () => {
    expect(read(['export default { title: makeTitle() };'])).toEqual({ problem: 'CallExpression statik bir metin değil' });
    expect(read(['export default { title: `${name}` };'])).toEqual({ problem: 'TemplateLiteral statik bir metin değil' });
    expect(read(['export default { title: missing };'])).toEqual({ problem: 'missing aynı dosyada sabit değil' });
    expect(read(["export const tr = { a: 'A' };"])).toEqual({ problem: 'default export yok' });
    expect(read(['const a = { b };', 'const b = { a };', 'export default a;'])).toEqual({ problem: 'a aynı dosyada sabit değil' });
  });
});
