import { describe, expect, it } from 'vitest';
import { formatStep } from '#src/steps/tools/format-step';
import { makeApp, makeProject } from './fixture';

const CONFIG = { '.prettierrc.json': `${JSON.stringify({ singleQuote: true, printWidth: 160 }, null, 2)}\n` };

describe('formatStep', () => {
  it('passes formatted source, config and docs', async () => {
    const dir = await makeProject({ ...CONFIG, 'src/good.ts': "export const a = 'x';\n", 'vite.config.ts': 'export default {};\n', 'README.md': '# App\n' });
    expect(await formatStep.run(makeApp(dir), dir)).toEqual([]);
  });

  it('checks every file of the app, not only src, and ignores .prettierignore', async () => {
    const dir = await makeProject({
      ...CONFIG,
      '.prettierignore': 'vite.config.ts\n',
      'src/bad.ts': 'export const a = "x"\n',
      'vite.config.ts': 'export default {  }\n',
    });
    expect(await formatStep.run(makeApp(dir), dir)).toEqual([
      { file: 'src/bad.ts', text: 'prettier biçiminde değil' },
      { file: 'vite.config.ts', text: 'prettier biçiminde değil' },
    ]);
  });

  it('skips generated code, lockfiles and git-ignored files', async () => {
    const dir = await makeProject({
      ...CONFIG,
      '.gitignore': 'dist/\n',
      'src/routeTree.gen.ts': 'export const a = "x"\n',
      'src/env.d.ts': 'declare const a: string\n',
      'dist/out.js': 'var a = "x"\n',
      'bun.lock': '{ "lockfileVersion": 1 }',
    });
    expect(await formatStep.run(makeApp(dir), dir)).toEqual([]);
  });
});
