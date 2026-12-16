import { describe, expect, it } from 'vitest';
import { scriptMessages } from '#src/steps/i18n/locale-script';

// Only `./account.json` and `./auth.json` are translation files of the inventory here.
const inventoryFile = (request: string): string | null => (['./account.json', './auth.json'].includes(request) ? request.slice(2, -'.json'.length) : null);
const read = (lines: string[]): ReturnType<typeof scriptMessages> => scriptMessages('tr/index.ts', lines.join('\n'), inventoryFile, { isJsx: false });

describe('scriptMessages', () => {
  it('reads a default-exported object through same-file constants, spreads, nesting and as const', () => {
    const lines = [
      'const apiErrors: Record<string, string> = {};',
      "const shared = { ok: 'Tamam' } as const;",
      "const tr = { nav: { home: 'Ana sayfa' }, ...shared, apiErrors, title: `Başlık`, ['fixed']: 'x' };",
      'export default tr;',
      'export type Translations = typeof tr;',
    ];
    const shared = new Map([
      ['nav.home', 3],
      ['ok', 2],
      ['title', 3],
      ['fixed', 3],
    ]);
    expect(read(lines)).toEqual({ messages: { nav: { home: 'Ana sayfa' }, ok: 'Tamam', apiErrors: {}, title: 'Başlık', fixed: 'x' }, lines: shared });
    expect(read(["export default { a: 'A' } satisfies Record<string, string>;"])).toEqual({ messages: { a: 'A' }, lines: new Map([['a', 1]]) });
  });

  it('takes a file that only gathers imported files, or holds types only, as no key source', () => {
    const gathering = ["import account from './account.json';", "import auth from './auth.json';", 'export default { account, auth };'];
    expect(read(gathering)).toEqual({ messages: {}, lines: new Map() });
    expect(read([...gathering.slice(0, 2), 'export default { account, auth,', "  own: 'Kendi' };"])).toEqual({
      messages: { own: 'Kendi' },
      lines: new Map([['own', 4]]),
    });
    expect(read(["export type Keys = 'a' | 'b';", "export { default } from './account.json';"])).toEqual({ isGathering: true });
  });

  it('says why a file cannot be read statically instead of passing it', () => {
    expect(read(['export default { title: makeTitle() };'])).toEqual({ problem: 'CallExpression statik bir metin değil' });
    expect(read(['export default { title: `${name}` };'])).toEqual({ problem: 'TemplateLiteral statik bir metin değil' });
    expect(read(['export default { title: missing };'])).toEqual({ problem: 'missing aynı dosyada sabit değil' });
    expect(read(["export const tr = { a: 'A' };"])).toEqual({ problem: 'default export yok' });
    expect(read(['const a = { b };', 'const b = { a };', 'export default a;'])).toEqual({ problem: 'a aynı dosyada sabit değil' });
  });

  it('fails what it cannot see whole: syntax errors, objects from outside the inventory, run-time keys, misnamed gathering (review 7)', () => {
    expect(read(['export default {'])).toEqual({ problem: expect.stringMatching(/^sözdizimi hatası: /) });
    expect(read(["import obj from '../elsewhere';", 'export default obj;'])).toEqual({ problem: 'default export başka modülden geliyor (../elsewhere)' });
    expect(read(["import obj from '../elsewhere';", "export default { ...obj, yes: 'Yes' };"])).toEqual({
      problem: 'yayılan değer başka modülden geliyor (../elsewhere)',
    });
    expect(read(["import list from './list';", 'export default { list };'])).toEqual({ problem: 'list başka modülden geliyor (./list)' });
    expect(read(["import auth from './auth.json';", 'export default { login: auth };'])).toEqual({
      problem: 'login alanı ./auth.json dosyasını başka adla topluyor',
    });
    expect(read(["export default { [name]: 'x' };"])).toEqual({ problem: 'anahtarı çalışırken hesaplanan bir alan var' });
    expect(read(["const text = 'a';", 'export default { ...text };'])).toEqual({ problem: 'yayılan değer bir nesne değil' });
    expect(read(["export { default } from '../shared/tr';"])).toEqual({ problem: 'default export başka modülden geliyor (../shared/tr)' });
  });
});
