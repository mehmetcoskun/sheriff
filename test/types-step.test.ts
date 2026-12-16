import { describe, expect, it } from 'vitest';
import { tsconfigProjects } from '#src/apps/tsconfig-projects';
import { typesStep } from '#src/steps/tools/types-step';
import { linkTools, makeApp, makeProject } from './fixture';

const STRICT = { compilerOptions: { strict: true, noEmit: true, module: 'Preserve', moduleResolution: 'bundler', types: [] } };

describe('typesStep', () => {
  it('passes a clean app without any typecheck script', async () => {
    const dir = await makeProject({ 'tsconfig.json': JSON.stringify({ ...STRICT, include: ['src'] }), 'src/a.ts': 'export const total: number = 1;\n' });
    await linkTools(dir);
    expect(await typesStep.run(makeApp(dir), dir)).toEqual([]);
  });

  it('reports errors from every referenced project of a solution tsconfig', async () => {
    const dir = await makeProject({
      'tsconfig.json': JSON.stringify({ files: [], references: [{ path: './tsconfig.app.json' }, { path: './tsconfig.node.json' }] }),
      'tsconfig.app.json': JSON.stringify({ ...STRICT, include: ['src'] }),
      'tsconfig.node.json': JSON.stringify({ ...STRICT, include: ['tools'] }),
      'src/a.ts': 'export const total: number = 1;\n',
      'tools/b.ts': "export const label: number = 'x';\n",
    });
    await linkTools(dir);
    expect(await tsconfigProjects(dir)).toEqual(['tsconfig.app.json', 'tsconfig.node.json']);
    expect(await typesStep.run(makeApp(dir), dir)).toEqual([
      { file: 'tools/b.ts', line: 1, text: "TS2322: Type 'string' is not assignable to type 'number'." },
    ]);
  });

  it('fails an app without tsconfig.json instead of skipping it', async () => {
    const dir = await makeProject({ 'src/a.ts': 'export const total = 1;\n' });
    expect(await typesStep.run(makeApp(dir), dir)).toEqual([{ file: 'tsconfig.json', text: 'tsconfig.json yok; tip kontrolü yapılamıyor' }]);
  });
});
