import { existsSync } from 'node:fs';
import { join } from 'node:path';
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
    expect(await tsconfigProjects(dir)).toEqual({
      projects: [
        { path: 'tsconfig.app.json', references: [] },
        { path: 'tsconfig.node.json', references: [] },
      ],
      missing: [],
    });
    expect(await typesStep.run(makeApp(dir), dir)).toEqual([
      { file: 'tools/b.ts', line: 1, text: "TS2322: Type 'string' is not assignable to type 'number'." },
    ]);
  });

  it('fails a reference that points nowhere instead of skipping it', async () => {
    const dir = await makeProject({ 'tsconfig.json': JSON.stringify({ files: [], references: [{ path: './tsconfig.app.json' }] }) });
    await linkTools(dir);
    expect(await typesStep.run(makeApp(dir), dir)).toEqual([{ file: 'tsconfig.app.json', text: 'tsconfig referansı bulunamadı; bu proje denetlenemiyor' }]);
  });

  it('checks a project that references an unbuilt composite project against its source, writing nothing', async () => {
    const dir = await makeProject({
      'tsconfig.json': JSON.stringify({ files: [], references: [{ path: './shared' }, { path: './web' }, { path: './tools' }] }),
      'shared/tsconfig.json': JSON.stringify({
        compilerOptions: { ...STRICT.compilerOptions, noEmit: false, composite: true, outDir: 'dist' },
        include: ['src'],
      }),
      'shared/src/index.ts': 'export const one: number = 1;\n',
      'tools/tsconfig.json': JSON.stringify({
        compilerOptions: { ...STRICT.compilerOptions, incremental: true, tsBuildInfoFile: './cache/t.tsbuildinfo' },
        include: ['*.ts'],
      }),
      'tools/x.ts': 'export const x = 1;\n',
      'web/tsconfig.json': JSON.stringify({ ...STRICT, include: ['src'], references: [{ path: '../shared' }] }),
      'web/src/main.ts': "import { one } from '../../shared/src/index';\n\nexport const two: string = one;\n",
    });
    await linkTools(dir);
    expect(await typesStep.run(makeApp(dir), dir)).toEqual([
      { file: 'web/src/main.ts', line: 3, text: "TS2322: Type 'number' is not assignable to type 'string'." },
    ]);
    expect([existsSync(join(dir, 'shared', 'dist')), existsSync(join(dir, 'tools', 'cache'))]).toEqual([false, false]);
  });

  it('fails an app without tsconfig.json instead of skipping it', async () => {
    const dir = await makeProject({ 'src/a.ts': 'export const total = 1;\n' });
    expect(await typesStep.run(makeApp(dir), dir)).toEqual([{ file: 'tsconfig.json', text: 'tsconfig.json yok; tip kontrolü yapılamıyor' }]);
  });

  it('does not apply to an app without TypeScript files, and fails one whose typescript is not installed', async () => {
    const plain = await makeProject({ 'src/a.js': 'export const total = 1;\n' });
    expect(await typesStep.run(makeApp(plain), plain)).toEqual({ reason: 'TypeScript dosyası yok' });
    const dir = await makeProject({ 'tsconfig.json': JSON.stringify({ ...STRICT, include: ['src'] }), 'src/a.ts': 'export const total = 1;\n' });
    expect(await typesStep.run(makeApp(dir), dir)).toEqual([{ file: 'package.json', text: 'typescript kurulu değil; tip kontrolü yapılamıyor' }]);
  });
});
