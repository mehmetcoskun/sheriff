import { rm } from 'node:fs/promises';
import { describe, expect, it } from 'vitest';
import { unusedStep } from '#src/steps/unused-step';
import { findingsOf, makeApp, makeProject } from './fixture';

describe('unusedStep', () => {
  it('reports an orphan file and passes once it is gone', async () => {
    const dir = await makeProject({
      'package.json': JSON.stringify({ name: 'x', type: 'module', main: 'src/index.ts' }),
      'src/index.ts': "import { used } from './used';\nconsole.log(used);",
      'src/used.ts': 'export const used = 1;',
      'src/orphan.ts': 'export const orphan = 1;',
      'src/gql/graphql.ts': 'export const generated = 1;',
    });
    expect(findingsOf(await unusedStep.run(makeApp(dir), dir))).toEqual([{ file: 'src/orphan.ts', text: 'hiçbir yerden kullanılmayan dosya' }]);
    expect(findingsOf(await unusedStep.run(makeApp(dir, { ignore: ['**/orphan.ts'] }), dir))).toEqual([]);
    await rm(`${dir}/src/orphan.ts`);
    expect(findingsOf(await unusedStep.run(makeApp(dir), dir))).toEqual([]);
  });

  it('leaves an ignored test file out of the run, so what only it imports is unused', async () => {
    const dir = await makeProject({
      'package.json': JSON.stringify({ name: 'x', type: 'module', main: 'src/index.ts', devDependencies: { vitest: '*' } }),
      'src/index.ts': "import { used } from './a';\nconsole.log(used);",
      'src/a.ts': 'export const used = 1;\nexport const onlyLegacy = 2;',
      'src/legacy/old.test.ts': "import { it } from 'vitest';\nimport { onlyLegacy } from '../a';\nit('x', () => onlyLegacy);",
    });
    const app = makeApp(dir, { ignore: ['src/legacy/**'] });
    expect(findingsOf(await unusedStep.run(app, dir))).toEqual([
      { file: 'package.json', line: 1, column: 71, text: 'kullanılmayan geliştirme paketi: vitest' },
      { file: 'src/a.ts', line: 2, column: 14, text: 'kullanılmayan export: onlyLegacy' },
    ]);
  });
});

describe('unusedStep knip setup and report (2.16)', () => {
  it('merges the app’s own knip setting with sheriff’s ignores and reports entry exports nobody uses', async () => {
    const dir = await makeProject({
      'package.json': JSON.stringify({ name: 'x', type: 'module', main: 'src/index.ts', devDependencies: { sheriff: '*' } }),
      'knip.json': JSON.stringify({ entry: ['src/index.ts', 'src/tool.ts'] }),
      'src/index.ts': "import { used } from './a';\nconsole.log(used);\nexport const unusedEntry = 1;",
      'src/a.ts': 'export const used = 1;',
      'src/tool.ts': 'console.log(1);',
      'src/gql/graphql.ts': 'export const generated = 1;',
    });
    expect(findingsOf(await unusedStep.run(makeApp(dir), dir))).toEqual([
      { file: 'src/index.ts', line: 3, column: 14, text: 'kullanılmayan export: unusedEntry' },
    ]);
  });

  it('names both sides of a duplicate export and says when knip itself fails', async () => {
    const dir = await makeProject({
      'package.json': JSON.stringify({ name: 'x', type: 'module', main: 'src/index.ts' }),
      'src/index.ts': "import first, { named } from './a';\nconsole.log(first, named);",
      'src/a.ts': 'export const named = 1;\nexport default named;',
    });
    expect(findingsOf(await unusedStep.run(makeApp(dir), dir))).toEqual([
      { file: 'src/a.ts', line: 1, column: 14, text: 'iki adla export edilmiş: named, default' },
    ]);
    const broken = await makeProject({ 'package.json': '{}', 'knip.ts': 'throw new Error("bad");' });
    const outcome = await unusedStep.run(makeApp(broken), broken);
    expect(findingsOf(outcome).map((finding) => finding.text)).toEqual([
      'knip ayarı okunamadı: error: bad',
      expect.stringMatching(/^araç hatası: knip çalışmadı: /),
    ]);
  });

  it('leaves the exports of a package’s published entry files alone', async () => {
    const dir = await makeProject({
      'package.json': JSON.stringify({ name: 'lib', type: 'module', exports: { './tools': './src/tools.ts' } }),
      'src/tools.ts': 'export const tool = 1;',
    });
    expect(findingsOf(await unusedStep.run(makeApp(dir), dir))).toEqual([]);
  });
});
