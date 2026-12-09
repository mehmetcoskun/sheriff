import { rm } from 'node:fs/promises';
import { unusedStep } from '#src/steps/unused-step';
import { describe, expect, it } from 'vitest';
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
    await rm(`${dir}/src/orphan.ts`);
    expect(await unusedStep.run(makeApp(dir), dir)).toEqual([]);
  });
});
