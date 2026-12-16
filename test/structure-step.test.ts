import { describe, expect, it } from 'vitest';
import { structureStep } from '#src/steps/structure/structure-step';
import { findingsOf, makeApp, makeProject } from './fixture';

describe('structureStep', () => {
  it('collects path, component, hook, import and comment findings and skips generated code', async () => {
    const dir = await makeProject({
      'src/UserCard.tsx': "import { api } from '../api';\nexport function Card() { return <div />; }\n",
      'src/gql/graphql.ts': '/*\n generated\n*/\nexport const a = 1;\n',
    });
    expect(findingsOf(await structureStep.run(makeApp(dir), dir)).map((finding) => finding.text)).toEqual([
      'dosya adı küçük harf ve tireli olmalı',
      'Card bileşeni card.tsx dosyasında durmalı',
      'üst klasöre çıkan import yerine kök takma adı (tsconfig paths ya da package.json imports, ör. @/*) tanımlanıp kullanılmalı: ../api',
    ]);
  });

  it('reads JavaScript and ESM/CommonJS TypeScript modules as well', async () => {
    const dir = await makeProject({
      'src/a-script.js': 'export const total = (x) => x;\n',
      'src/b-view.jsx': 'export const view = (v) => v;\n',
      'src/c-module.mts': 'export const module = (m: number) => m;\n',
      'src/d-common.cts': 'export const common = (n: number) => n;\n',
    });
    const files = findingsOf(await structureStep.run(makeApp(dir, { hasReact: false }), dir)).map((finding) => finding.file);
    expect(files).toEqual(['src/a-script.js', 'src/b-view.jsx', 'src/c-module.mts', 'src/d-common.cts']);
  });

  it('leaves component rules out of apps without React', async () => {
    const dir = await makeProject({ 'src/server.tsx': 'export function Server() { return <div />; }\nexport function Other() { return <div />; }\n' });
    expect(findingsOf(await structureStep.run(makeApp(dir, { hasReact: false }), dir))).toEqual([]);
  });

  it('fails an app whose every source file is ignored and counts the files sheriff.json ignores', async () => {
    const dir = await makeProject({
      'src/legacy/old.ts': 'export const old = 1;\n',
      'src/kept.ts': 'export const kept = 1;\n',
      'src/gql/made.ts': 'export const made = 1;\n',
    });
    const legacy = await structureStep.run(makeApp(dir, { ignore: ['**/gql/**', '**/legacy/**'] }), dir);
    expect(legacy).toEqual({ findings: [], notes: [{ file: 'sheriff.json', text: 'ignore ile dışlanan dosya: 1' }] });
    const everything = await structureStep.run(makeApp(dir, { ignore: ['**/gql/**', 'src/**'] }), dir);
    expect(findingsOf(everything)).toEqual([{ file: '', text: 'denetlenen kaynak dosya yok (src)' }]);
    expect(findingsOf(await structureStep.run(makeApp(dir, { sourceDirs: [] }), dir))[0]?.text).toBe('denetlenen kaynak dosya yok (kaynak klasörü yok)');
  });
});
