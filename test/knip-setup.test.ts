import { describe, expect, it } from 'vitest';
import { unusedStep } from '#src/steps/unused-step';
import { findingsOf, makeApp, makeProject } from './fixture';

const MANIFEST = JSON.stringify({ name: 'x', type: 'module', main: 'src/index.ts' });
const ENTRY = "import { used } from './used';\nconsole.log(used);\nexport const unusedEntry = 1;";
const files = (extra: Record<string, string>): Record<string, string> => ({
  'package.json': MANIFEST,
  'src/index.ts': ENTRY,
  'src/used.ts': 'export const used = 1;',
  ...extra,
});
const UNUSED_ENTRY = { file: 'src/index.ts', line: 3, column: 14, text: 'kullanılmayan export: unusedEntry' };

describe('knip setting (review 8)', () => {
  it('takes a single-string ignore and forces entry exports in every workspace', async () => {
    const config = { ignore: 'src/legacy/**', workspaces: { '.': { includeEntryExports: false } } };
    const dir = await makeProject(files({ 'knip.json': JSON.stringify(config), 'src/legacy/old.ts': 'export const old = 1;' }));
    expect(findingsOf(await unusedStep.run(makeApp(dir), dir))).toEqual([UNUSED_ENTRY]);
  });

  it('fails a setting that switches a kind of finding off', async () => {
    const config = { exclude: ['exports'], rules: { types: 'off' }, include: ['files', 'exports'] };
    const dir = await makeProject(files({ 'knip.json': JSON.stringify(config) }));
    expect(findingsOf(await unusedStep.run(makeApp(dir), dir))).toEqual([
      { file: 'knip.json', text: 'knip ayarı exports denetimini kapatıyor (exclude)' },
      { file: 'knip.json', text: 'knip ayarı yalnız files, exports denetimlerini açıyor (include)' },
      { file: 'knip.json', text: 'knip ayarı types denetimini kapatıyor (rules)' },
    ]);
  });

  it('reads a setting written as code for its real value and lists its dependency exceptions', async () => {
    const code = "export default () => ({ includeEntryExports: false, ignoreDependencies: ['runtime-loaded'] });";
    const dir = await makeProject(files({ 'knip.ts': code }));
    const outcome = await unusedStep.run(makeApp(dir), dir);
    expect(findingsOf(outcome)).toEqual([{ file: 'knip.ts', text: 'knip ayarı includeEntryExports değerini kapatıyor' }]);
    expect(Array.isArray(outcome) || 'reason' in outcome ? [] : outcome.notes.map((note) => note.text)).toEqual([
      'knip ayarı kod biçiminde; sheriff varsayılanları eklenmeden kendi hâliyle çalıştı',
      'knip istisnası (ignoreDependencies): runtime-loaded',
    ]);
  });
});

describe('unused exports that leave the app (review 8, R6.2)', () => {
  it('excepts files a conditional or string exports field publishes, and members of an enum registered with GraphQL', async () => {
    const manifest = JSON.stringify({ name: 'x', type: 'module', exports: { '.': { import: './src/index.ts', types: './src/index.ts' } } });
    const kinds = "export enum Kind { A = 'A', B = 'B' }\nregisterEnumType(Kind, { name: 'Kind' });";
    const index = "import { Kind } from './kind';\nexport const first = Kind.A;\nexport const second = 2;";
    const dir = await makeProject({ 'package.json': manifest, 'src/index.ts': index, 'src/kind.ts': kinds });
    expect(findingsOf(await unusedStep.run(makeApp(dir), dir))).toEqual([]);
  });
});
