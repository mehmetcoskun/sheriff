import { existsSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { tsconfigProjects } from '#src/apps/tsconfig-projects';
import { lintStep } from '#src/steps/tools/lint-step';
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
      { file: 'tools/b.ts', line: 1, column: 14, text: "TS2322: Type 'string' is not assignable to type 'number'." },
    ]);
  });

  it('fails every TypeScript file when the tsconfig graph checks nothing: empty, or only referencing itself', async () => {
    const outside = 'hiçbir tsconfig projesi bu dosyayı kapsamıyor; tip kontrolü dışında kalıyor';
    const empty = await makeProject({ 'tsconfig.json': JSON.stringify({ files: [], references: [] }), 'src/a.ts': "export const a: number = 'x';\n" });
    await linkTools(empty);
    expect(await typesStep.run(makeApp(empty), empty)).toEqual([{ file: 'src/a.ts', text: outside }]);
    const looped = await makeProject({ 'tsconfig.json': JSON.stringify({ files: [], references: [{ path: '.' }] }), 'src/a.ts': 'export const a = 1;\n' });
    await linkTools(looped);
    expect(await typesStep.run(makeApp(looped), looped)).toEqual([{ file: 'src/a.ts', text: outside }]);
  });

  it('fails a TypeScript file that no project includes, and passes once one does', async () => {
    const files = {
      'tsconfig.json': JSON.stringify({ ...STRICT, include: ['src'] }),
      'src/a.ts': 'export const a = 1;\n',
      'codegen.ts': 'export const b = 2;\n',
    };
    const dir = await makeProject(files);
    await linkTools(dir);
    expect(await typesStep.run(makeApp(dir), dir)).toEqual([
      { file: 'codegen.ts', text: 'hiçbir tsconfig projesi bu dosyayı kapsamıyor; tip kontrolü dışında kalıyor' },
    ]);
    const covered = await makeProject({ ...files, 'tsconfig.json': JSON.stringify({ ...STRICT, include: ['src', 'codegen.ts'] }) });
    await linkTools(covered);
    expect(await typesStep.run(makeApp(covered), covered)).toEqual([]);
  });
});

describe('typesStep references and missing setup', () => {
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
      { file: 'web/src/main.ts', line: 3, column: 14, text: "TS2322: Type 'number' is not assignable to type 'string'." },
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

describe('typesStep and lintStep before astro sync', () => {
  const files = {
    'tsconfig.json': JSON.stringify({ extends: 'astro/tsconfigs/strict', include: ['.astro/types.d.ts', 'src'] }),
    'src/content.config.ts': "import { defineCollection } from 'astro:content';\nexport const collections = { blog: defineCollection({}) };\n",
  };

  it('gives one finding that names astro sync when the generated .astro types are missing, in both steps', async () => {
    const dir = await makeProject(files);
    const app = makeApp(dir, { hasReact: false, dependencies: ['astro'] });
    const expected = [
      { file: '.astro/types.d.ts', text: 'Astro tipleri üretilmemiş; uygulamada `bunx astro sync` çalıştır, tip ve lint denetimi bundan sonra anlamlı' },
    ];
    expect(await typesStep.run(app, dir)).toEqual(expected);
    expect(await lintStep.run(app, dir)).toEqual(expected);
  });

  it('runs both steps as usual once the types exist, and never asks a non-Astro app', async () => {
    const dir = await makeProject({ ...files, '.astro/types.d.ts': '/// <reference types="astro/client" />\n' });
    const astro = await lintStep.run(makeApp(dir, { hasReact: false, dependencies: ['astro'] }), dir);
    const plain = await lintStep.run(makeApp(dir, { hasReact: false }), dir);
    for (const outcome of [astro, plain]) expect(JSON.stringify(outcome)).not.toContain('astro sync');
  });
});
