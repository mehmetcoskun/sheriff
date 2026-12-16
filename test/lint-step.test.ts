import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { lintStep } from '#src/steps/tools/lint-step';
import { makeApp, makeProject } from './fixture';

const NODE_PROFILE = join(import.meta.dirname, '..', 'oxlint.node.json');
const PROJECT = {
  '.oxlintrc.json': JSON.stringify({ extends: [NODE_PROFILE] }),
  'tsconfig.json': JSON.stringify({ compilerOptions: { strict: true, module: 'Preserve', moduleResolution: 'bundler', types: [] }, include: ['src'] }),
};

describe('lintStep', () => {
  it('passes clean code without any lint script', async () => {
    const dir = await makeProject({ ...PROJECT, 'src/load.ts': 'export async function load(): Promise<number> {\n  return await Promise.resolve(1);\n}\n' });
    expect(await lintStep.run(makeApp(dir, { hasReact: false }), dir)).toEqual([]);
  });

  it('runs type-aware rules, so a floating promise is reported', async () => {
    const dir = await makeProject({ ...PROJECT, 'src/load.ts': 'async function load(): Promise<void> {}\nload();\nexport const done = true;\n' });
    const findings = await lintStep.run(makeApp(dir, { hasReact: false }), dir);
    expect(findings).toEqual([expect.objectContaining({ file: 'src/load.ts', line: 2, text: expect.stringContaining('no-floating-promises') })]);
  });

  it('reports a tsconfig the type-aware engine cannot read once, as a tool limit', async () => {
    const tsconfig = { compilerOptions: { strict: true, baseUrl: '.', paths: { '@/*': ['src/*'] } }, include: ['src'] };
    const dir = await makeProject({ ...PROJECT, 'tsconfig.json': JSON.stringify(tsconfig, null, 2), 'src/a.ts': 'export const total = 1;\n' });
    const findings = await lintStep.run(makeApp(dir, { hasReact: false }), dir);
    expect(findings).toEqual([{ file: 'tsconfig.json', text: expect.stringContaining('tip bilgili lint bu tsconfig dosyasını okuyamıyor') }]);
  });

  it('fails an app without .oxlintrc.json instead of linting with defaults', async () => {
    const dir = await makeProject({ 'src/a.ts': 'export const a = 1;\n' });
    expect(await lintStep.run(makeApp(dir), dir)).toEqual([{ file: '.oxlintrc.json', text: '.oxlintrc.json yok; lint çalıştırılamıyor' }]);
  });
});
