import { rm } from 'node:fs/promises';
import { describe, expect, it } from 'vitest';
import { unusedStep } from '#src/steps/unused-step';
import { makeApp, makeProject } from './fixture';

describe('unusedStep', () => {
  it('reports an orphan file and passes once it is gone', async () => {
    const dir = await makeProject({
      'package.json': JSON.stringify({ name: 'x', type: 'module', main: 'src/index.ts' }),
      'src/index.ts': "export { used } from './used';",
      'src/used.ts': 'export const used = 1;',
      'src/orphan.ts': 'export const orphan = 1;',
      'src/gql/graphql.ts': 'export const generated = 1;',
    });
    expect(await unusedStep.run(makeApp(dir), dir)).toEqual([{ file: 'src/orphan.ts', text: 'hiçbir yerden kullanılmayan dosya' }]);
    expect(await unusedStep.run(makeApp(dir, { ignore: ['**/orphan.ts'] }), dir)).toEqual([]);
    await rm(`${dir}/src/orphan.ts`);
    expect(await unusedStep.run(makeApp(dir), dir)).toEqual([]);
  });

  it('leaves an ignored test file out of the run, so what only it imports is unused', async () => {
    const dir = await makeProject({
      'package.json': JSON.stringify({ name: 'x', type: 'module', main: 'src/index.ts', devDependencies: { vitest: '*' } }),
      'src/index.ts': "export { used } from './a';",
      'src/a.ts': 'export const used = 1;\nexport const onlyLegacy = 2;',
      'src/legacy/old.test.ts': "import { it } from 'vitest';\nimport { onlyLegacy } from '../a';\nit('x', () => onlyLegacy);",
    });
    const app = makeApp(dir, { ignore: ['src/legacy/**'] });
    expect(await unusedStep.run(app, dir)).toEqual([
      { file: 'package.json', line: 1, text: 'kullanılmayan geliştirme paketi: vitest' },
      { file: 'src/a.ts', line: 2, text: 'kullanılmayan export: onlyLegacy' },
    ]);
  });
});
