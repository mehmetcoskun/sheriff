import { describe, expect, it } from 'vitest';
import { importFindings } from '#src/steps/structure/imports';
import { parse } from './fixture';

const ALIASES = [
  { prefix: '@/', target: 'src/renderer/src' },
  { prefix: '@shared/', target: 'src/shared' },
];

const textsOf = (path: string, lines: string[]): string[] => importFindings(parse(path, lines), ALIASES).map((finding) => finding.text);

describe('importFindings', () => {
  it('fails an import that climbs to a parent folder and writes the aliased path it should be', () => {
    const source = parse('src/renderer/src/pages/home.ts', ["import { api } from '../api';", 'export const home = api;']);
    expect(importFindings(source, ALIASES)).toEqual([
      { file: 'src/renderer/src/pages/home.ts', line: 1, column: 1, text: 'üst klasöre çıkan import yerine @/api yazılmalı: ../api' },
    ]);
  });

  it('passes a same-folder import and an import into a subfolder', () => {
    expect(textsOf('src/renderer/src/pages/home.ts', ["import { api } from './api';", "import { row } from './parts/row';"])).toEqual([]);
  });

  it('fails parent re-exports and dynamic imports too', () => {
    const source = parse('src/shared/index.ts', ["export { a, b } from '../a';", "export const load = () => import('../lazy');"]);
    expect(importFindings(source, ALIASES).map((finding) => finding.line)).toEqual([1, 2]);
    expect(importFindings(source, ALIASES)[0]?.text).toBe(
      'üst klasöre çıkan import; src/a hiçbir takma adın klasöründe değil, ona bir takma ad tanımlanmalı: ../a',
    );
    expect(textsOf('src/shared/index.ts', ["import x from '@shared/a/../b';"])).toEqual([
      'üst klasöre çıkan import yerine @/ ya da @shared/ ile başlayan yol kullanılmalı: @shared/a/../b',
    ]);
  });

  it('fails every other place a module path is written', () => {
    const lines = [
      "const config = require('../config');",
      "const where = require.resolve('../where');",
      "vi.mock('../api');",
      "const real = await vi.importActual('../api');",
      "jest.mock('../store');",
      'const kept = jest.requireActual(`../store`);',
      "const pages = import.meta.glob(['../pages/*.ts', '!../pages/skip.ts']);",
      "type Api = import('../api').Api;",
      "import legacy = require('../legacy');",
      "import { b } from './a/../b';",
    ];
    expect(importFindings(parse('src/renderer/src/pages/home.ts', lines), ALIASES).map((finding) => finding.line)).toEqual([1, 2, 3, 4, 5, 6, 7, 7, 8, 9, 10]);
  });

  it('fails a root alias that lands in the importing file’s own folder and names the ./ path', () => {
    const texts = textsOf('src/renderer/src/pages/home.ts', [
      "import { api } from '@/pages/api';",
      "import pages from '@/pages';",
      "import { x } from '@/other/x';",
    ]);
    expect(texts).toEqual(['aynı klasör ./ ile yazılmalı: @/pages/api yerine ./api', 'aynı klasör ./ ile yazılmalı: @/pages yerine .']);
  });

  it('leaves package imports and interpolated requests alone', () => {
    expect(textsOf('src/renderer/src/pages/home.ts', ["import React from 'react';", 'const lazy = (name: string) => import(`../${name}`);'])).toEqual([]);
  });

  it('asks for an alias when the app has none', () => {
    const [finding] = importFindings(parse('src/a/b.ts', ["import x from '../x';"]), []);
    expect(finding?.text).toContain('kök takma adı');
  });
});

describe('importFindings on paths the code fixes before it runs (review 5)', () => {
  const HOME = 'src/renderer/src/pages/home.ts';

  it('reads wrapped, concatenated and computed forms and ignores a local require', () => {
    const lines = [
      "require(('../foo'));",
      "export const lazy = import('../foo' as const);",
      "vi['mock']('../api');",
      "export const joined = import('../' + 'foo');",
      "export const template = import(`../${'foo'}`);",
      "export function local(require: (path: string) => void) { require('../file'); }",
      "export function mocked(vi: { mock: (path: string) => void }) { vi.mock('../other'); }",
    ];
    expect(importFindings(parse(HOME, lines), ALIASES).map((finding) => finding.line)).toEqual([1, 2, 3, 4, 5]);
  });

  it('turns ./a/../b into the plain relative path, not an alias', () => {
    expect(textsOf(HOME, ["import x from './a/../b';", "import y from './a/../../pages/c';"])).toEqual([
      'üst klasöre çıkan import yerine ./b yazılmalı: ./a/../b',
      'üst klasöre çıkan import yerine ./c yazılmalı: ./a/../../pages/c',
    ]);
  });

  it('follows the alias to the file it loads: a subfolder index is not the same folder', () => {
    const files = new Set(['src/renderer/src/pages/b/index.ts', 'src/renderer/src/pages/c.ts']);
    const resolve = (target: string): string | null => [`${target}/index.ts`, `${target}.ts`].find((path) => files.has(path)) ?? null;
    const texts = importFindings(parse(HOME, ["import b from '@/pages/b';", "import c from '@/pages/c';"]), ALIASES, resolve).map((finding) => finding.text);
    expect(texts).toEqual(['aynı klasör ./ ile yazılmalı: @/pages/c yerine ./c']);
  });
});

describe('importFindings on mock calls by binding (review 6)', () => {
  it('reads a parenthesized vi and an imported alias, but not a local object called vi', () => {
    const lines = [
      "import { vi as mocker } from 'vitest';",
      "(vi).mock('../api');",
      "mocker.mock('../store');",
      'const local = { mock: (path: string) => path };',
      "export function run() { const vi = local; vi.mock('../other'); }",
    ];
    expect(importFindings(parse('src/renderer/src/pages/home.ts', lines), ALIASES).map((finding) => finding.line)).toEqual([2, 3]);
  });
});
