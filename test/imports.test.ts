import { describe, expect, it } from 'vitest';
import { importFindings } from '#src/steps/structure/imports';
import { parse } from './fixture';

const ALIASES = [
  { prefix: '@/', target: 'src/renderer/src' },
  { prefix: '@shared/', target: 'src/shared' },
];

describe('importFindings', () => {
  it('fails an import that climbs to a parent folder and names the alias for that folder', () => {
    const source = parse('src/renderer/src/pages/home.ts', ["import { api } from '../api';", 'export const home = api;']);
    expect(importFindings(source, ALIASES)).toEqual([
      { file: 'src/renderer/src/pages/home.ts', line: 1, column: 1, text: 'üst klasöre çıkan import yerine @/ yolu kullanılmalı: ../api' },
    ]);
  });

  it('passes a same-folder import', () => {
    const source = parse('src/renderer/src/pages/home.ts', ["import { api } from './api';", 'export const home = api;']);
    expect(importFindings(source, ALIASES)).toEqual([]);
  });

  it('fails parent re-exports and dynamic imports too', () => {
    const source = parse('src/shared/index.ts', ["export { a, b } from '../a';", "export const load = () => import('../lazy');"]);
    expect(importFindings(source, ALIASES).map((finding) => finding.line)).toEqual([1, 2]);
    expect(importFindings(source, ALIASES)[0]?.text).toContain('@shared/');
  });

  it('asks for an alias when the app has none', () => {
    const [finding] = importFindings(parse('src/a/b.ts', ["import x from '../x';"]), []);
    expect(finding?.text).toContain('kök takma adı');
  });
});
