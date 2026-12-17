import { writeFile } from 'node:fs/promises';
import { join } from 'node:path';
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

  it('reports a file prettier cannot parse next to the unformatted ones', async () => {
    const dir = await makeProject({ ...CONFIG, 'src/broken.ts': 'const x = ;\n', 'src/bad.ts': 'export const a = "x"\n' });
    expect(await formatStep.run(makeApp(dir), dir)).toEqual([
      { file: 'src/broken.ts', text: 'prettier okuyamıyor: SyntaxError: Expression expected. (1:11)' },
      { file: 'src/bad.ts', text: 'prettier biçiminde değil' },
    ]);
  });

  it('names files with spaces in both kinds of finding, and does not read code frames as files', async () => {
    const dir = await makeProject({ ...CONFIG, 'src/my file.ts': 'const x = {\n  a: b.c: 1,\n};\n', 'src/other file.ts': 'export const a = "x"\n' });
    const findings = await formatStep.run(makeApp(dir), dir);
    expect(findings).toEqual([
      { file: 'src/my file.ts', text: expect.stringMatching(/^prettier okuyamıyor: SyntaxError/) },
      { file: 'src/other file.ts', text: 'prettier biçiminde değil' },
    ]);
  });

  it('checks lists longer than one command line in parts, and fails an app with nothing left to check', async () => {
    const many = Object.fromEntries(Array.from({ length: 450 }, (_unused, index) => [`src/f${index}.ts`, `export const value${index} = 1;\n`]));
    const dir = await makeProject({ ...CONFIG, ...many, 'src/f449.ts': 'export const last = "x"\n' });
    expect(await formatStep.run(makeApp(dir), dir)).toEqual([{ file: 'src/f449.ts', text: 'prettier biçiminde değil' }]);
    const empty = await makeProject({ '.gitignore': '*\n', 'src/a.ts': 'x' });
    expect(await formatStep.run(makeApp(empty), empty)).toEqual([{ file: '', text: 'biçimi denetlenecek dosya yok (hepsi ignore edilmiş ya da git dışı)' }]);
  });

  it('sees a file added after an earlier listing in the same process', async () => {
    const dir = await makeProject({ ...CONFIG, 'src/a.ts': "export const a = 'x';\n" });
    expect(await formatStep.run(makeApp(dir), dir)).toEqual([]);
    await writeFile(join(dir, 'src', 'b.ts'), 'export const b = "x"\n');
    expect(await formatStep.run(makeApp(dir), dir)).toEqual([{ file: 'src/b.ts', text: 'prettier biçiminde değil' }]);
  });

  it("formats with sheriff's profile, so the app's own setting changes nothing and imports are sorted", async () => {
    const loose = { '.prettierrc.json': '{ "printWidth": 40, "semi": false, "singleQuote": false }\n' };
    const long = "export const message = 'a line that is longer than forty characters';\n";
    const unsorted = "import { b } from './b';\nimport { join } from 'node:path';\n\nexport const a = join(b);\n";
    const dir = await makeProject({ ...loose, 'src/long.ts': long, 'src/unsorted.ts': unsorted });
    expect(await formatStep.run(makeApp(dir), dir)).toEqual([{ file: 'src/unsorted.ts', text: 'prettier biçiminde değil' }]);
  });

  it('ignores an .editorconfig that would change indentation', async () => {
    const dir = await makeProject({ ...CONFIG, '.editorconfig': '[*]\nindent_style = tab\n', 'src/a.ts': 'export function a(): number {\n  return 1;\n}\n' });
    expect(await formatStep.run(makeApp(dir), dir)).toEqual([]);
  });
});

describe('formatStep Astro', () => {
  const page = "---\nimport { title } from './title';\n---\n\n<h1>{title}</h1>\n";

  it('formats Astro files with the Astro parser and fails one that is not formatted', async () => {
    const dir = await makeProject({
      'src/pages/index.astro': page,
      'src/pages/about.astro': '<h1   >About</h1>\n',
      'src/pages/title.ts': "export const title = 'x';\n",
    });
    expect(await formatStep.run(makeApp(dir, { dependencies: ['astro'] }), dir)).toEqual([{ file: 'src/pages/about.astro', text: 'prettier biçiminde değil' }]);
  });

  it('sorts Tailwind classes in an Astro file: an unsorted list fails, a sorted one passes', async () => {
    const dir = await makeProject({
      'package.json': `${JSON.stringify({ devDependencies: { tailwindcss: '^4.1.0' } }, null, 2)}\n`,
      'src/styles/global.css': "@import 'tailwindcss';\n",
      'src/pages/sorted.astro': '<div class="flex p-4">x</div>\n',
      'src/pages/unsorted.astro': '<div class="p-4 flex">x</div>\n',
    });
    expect(await formatStep.run(makeApp(dir, { dependencies: ['astro', 'tailwindcss'] }), dir)).toEqual([
      { file: 'src/pages/unsorted.astro', text: 'prettier biçiminde değil' },
    ]);
  });

  it('gives a tool error, not a pass, when the app does not bring the Astro parser', async () => {
    const dir = await makeProject({ 'src/pages/index.astro': page });
    const findings = await formatStep.run(makeApp(dir), dir);
    expect(findings).toEqual([expect.objectContaining({ isToolError: true, text: expect.stringContaining('astro') })]);
  });
});
