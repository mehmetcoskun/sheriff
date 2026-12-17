import { mkdir, readFile, symlink, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { transform } from '@astrojs/compiler-rs';
import { format } from 'prettier';
import { describe, expect, it } from 'vitest';
import { appProfile } from '#src/profile/app-profile';
import { refereePrettier } from '#src/profile/referee-settings';
import { settingsText } from '#src/profile/settings-text';
import { isRecord } from '#src/source/parse-jsonc';
import { runCommand } from '#src/source/run-command';
import { astroSorterFindings } from '#src/steps/config/prettier-config';
import { formatStep } from '#src/steps/tools/format-step';
import { findingsOf, makeApp, makeProject } from './fixture';

const PAGE = [
  '---',
  "import Icon from '../components/icon.astro';",
  'const year = 2026;',
  "const owner = 'Moon Workshop';",
  '---',
  '<div class="p-4 flex bg-red-500">',
  '  <span>',
  '    © {year} {owner}',
  '  </span>',
  '  <span>{year} <strong>name</strong></span>',
  '  <span><Icon /> {owner}</span>',
  "  <p class:list={['p-4 flex', { hidden: year > 1 }]}>{owner}</p>",
  '</div>',
  '',
].join('\n');
const CLASS_VALUE = /class="([^"]*)"/g;
// Tailwind's own scan of the app's files, then a fresh build per candidate: what each class found adds to the compiled CSS.
const SCAN_SCRIPT = [
  "import { readFileSync } from 'node:fs';",
  "import { createRequire } from 'node:module';",
  "import { Scanner } from '@tailwindcss/oxide';",
  "import { compile } from 'tailwindcss';",
  'const require = createRequire(import.meta.url);',
  "const loadStylesheet = async (_id, base) => ({ path: require.resolve('tailwindcss/index.css'), base, content: readFileSync(require.resolve('tailwindcss/index.css'), 'utf8') });",
  "const candidates = new Scanner({ sources: [{ base: process.cwd(), pattern: 'prettier-astro.mjs', negated: false }] }).scan();",
  'const used = [];',
  'for (const candidate of candidates) {',
  '  const compiler = await compile("@import \'tailwindcss\';", { base: process.cwd(), loadStylesheet });',
  '  const empty = compiler.build([]);',
  '  if (compiler.build([candidate]) !== empty) used.push(candidate);',
  '}',
  'console.log(JSON.stringify(used));',
  '',
].join('\n');

const INSTALL_TIMEOUT = 120_000;

async function astroApp(files: Record<string, string> = {}) {
  const dir = await makeProject({
    'package.json': `${JSON.stringify({ devDependencies: { tailwindcss: '^4.1.0' } }, null, 2)}\n`,
    'src/styles/global.css': "@import 'tailwindcss';\n",
    'src/pages/base.astro': PAGE,
    ...files,
  });
  return makeApp(dir, { hasReact: false, dependencies: ['astro', 'tailwindcss'] });
}

// What the page renders, as Astro 7 compiles it (whitespace-only text dropped, edges trimmed); class order aside, formatting must not change it.
function rendered(text: string): string {
  const code = transform(text, { filename: 'base.astro', compact: 'jsx' }).code;
  const start = code.indexOf('$$render`');
  const template = code.slice(start, code.indexOf('`;', start));
  return template.replaceAll(CLASS_VALUE, (_match, value: string) => `class="${value.split(/\s+/).sort().join(' ')}"`);
}

async function formatted(app: Awaited<ReturnType<typeof astroApp>>, text: string): Promise<string> {
  const { overrides, ...options } = refereePrettier(app, await appProfile(app));
  const parser = Array.isArray(overrides) && isRecord(overrides[0]) && isRecord(overrides[0]['options']) ? overrides[0]['options']['parser'] : undefined;
  return format(text, { ...options, parser: typeof parser === 'string' ? parser : 'astro', filepath: join(app.dir, 'src/pages/base.astro') });
}

describe('Astro formatting with Tailwind', () => {
  it('sorts static classes, leaves class:list alone, and keeps what the page renders', async () => {
    const app = await astroApp();
    const once = await formatted(app, PAGE);
    expect(once).toContain('<div class="flex bg-red-500 p-4">');
    expect(once).toContain("class:list={['p-4 flex', { hidden: year > 1 }]}");
    expect(rendered(once)).toBe(rendered(PAGE));
    expect(await formatted(app, once)).toBe(once);
  });

  it('leaves the classes of an element under prettier-ignore as written, and still sorts its neighbours', async () => {
    const app = await astroApp();
    const page =
      '<div>\n  <!-- prettier-ignore -->\n  <p class="p-4 flex">x</p>\n  <p class="p-4 flex">y</p>\n  <!-- prettier-ignore -->\n  <section class="p-4 flex"><b class="p-4 flex">z</b></section>\n</div>\n';
    const once = await formatted(app, page);
    expect(once).toContain('<!-- prettier-ignore -->\n  <p class="p-4 flex">x</p>');
    expect(once).toContain('<p class="flex p-4">y</p>');
    expect(once).toContain('<!-- prettier-ignore -->\n  <section class="p-4 flex"><b class="p-4 flex">z</b></section>');
  });

  it('leaves a class value with an HTML entity as written, and a file the compiler cannot read as it is', async () => {
    const app = await astroApp();
    const plugins = refereePrettier(app, await appProfile(app))['plugins'];
    const sorter = (Array.isArray(plugins) ? plugins : []).find(
      (plugin): plugin is string => typeof plugin === 'string' && plugin.endsWith('prettier-astro.mjs'),
    );
    const { parsers } = await import(sorter ?? 'missing-sorter');
    const preprocess = parsers['astro-sorted'].preprocess;
    expect(await preprocess('<p class="p-4 flex &amp; x">y</p>\n', {})).toBe('<p class="p-4 flex &amp; x">y</p>\n');
    expect(await preprocess('<p class="p-4 flex [&>svg]:size-4">y</p>\n', {})).toBe('<p class="flex p-4 [&>svg]:size-4">y</p>\n');
    const unreadable = '<p class="b \\" a">x</p>\n';
    expect(await preprocess(unreadable, {})).toBe(unreadable);
  });

  it('keeps one sorter per stylesheet in a process, so a utility one app defines is not read with another app’s', async () => {
    const app = await astroApp({
      'src/styles/plain.css': "@import 'tailwindcss';\n",
      'src/styles/card.css': "@import 'tailwindcss';\n@utility card {\n  padding: 1rem;\n}\n",
    });
    const plugins = refereePrettier(app, await appProfile(app))['plugins'];
    const sorter = (Array.isArray(plugins) ? plugins : []).find(
      (plugin): plugin is string => typeof plugin === 'string' && plugin.endsWith('prettier-astro.mjs'),
    );
    const { parsers } = await import(sorter ?? 'missing-sorter');
    const preprocess = parsers['astro-sorted'].preprocess;
    const page = '<p class="flex card">y</p>\n';
    const filepath = join(app.dir, 'src/pages/base.astro');
    const sorted = async (stylesheet: string) => preprocess(page, { filepath, tailwindStylesheet: join(app.dir, stylesheet) });
    expect([await sorted('src/styles/plain.css'), await sorted('src/styles/card.css')]).toEqual([
      '<p class="card flex">y</p>\n',
      '<p class="flex card">y</p>\n',
    ]);
  });

  it('fails an unsorted static class in the format step and passes the formatted page', async () => {
    const app = await astroApp({ 'src/components/icon.astro': '<i></i>\n' });
    const once = await formatted(app, PAGE);
    expect(await formatStep.run(app, app.dir)).toEqual([{ file: 'src/pages/base.astro', text: 'prettier biçiminde değil' }]);
    const sorted = await astroApp({ 'src/components/icon.astro': '<i></i>\n', 'src/pages/base.astro': once });
    expect(await formatStep.run(sorted, sorted.dir)).toEqual([]);
    expect(await readFile(join(sorted.dir, 'src/pages/base.astro'), 'utf8')).toBe(once);
  });
});

describe('Astro sorter plugin in the app', () => {
  const LOCAL_PACKAGES = [
    'prettier',
    'prettier-plugin-astro',
    'prettier-plugin-tailwindcss',
    '@ianvs/prettier-plugin-sort-imports',
    '@astrojs/compiler-rs',
    'tailwindcss',
  ];
  const sheriffModules = join(import.meta.dirname, '..', 'node_modules');

  async function linked(app: Awaited<ReturnType<typeof astroApp>>, names = LOCAL_PACKAGES): Promise<void> {
    await mkdir(join(app.dir, 'node_modules', '@ianvs'), { recursive: true });
    await mkdir(join(app.dir, 'node_modules', '@astrojs'), { recursive: true });
    await Promise.all(names.map((name) => symlink(join(sheriffModules, name), join(app.dir, 'node_modules', name))));
  }

  it('writes sheriff’s sorter beside the setting, and the local Prettier then judges .astro files as the referee does', async () => {
    const app = await astroApp({ 'src/components/icon.astro': '<i></i>\n' });
    const profile = await appProfile(app);
    expect(profile.prettier['plugins']).toEqual([
      '@ianvs/prettier-plugin-sort-imports',
      'prettier-plugin-astro',
      './prettier-astro.mjs',
      'prettier-plugin-tailwindcss',
    ]);
    expect(profile.prettier['overrides']).toEqual([{ files: '*.astro', options: { parser: 'astro-sorted' } }]);
    expect(profile.tools.map((tool) => tool.name)).toContain('@astrojs/compiler-rs');
    await writeFile(join(app.dir, '.prettierrc.json'), await settingsText(profile.prettier));
    await writeFile(join(app.dir, 'prettier-astro.mjs'), profile.astroSorter ?? '');
    await linked(app);
    const local = await runCommand(['bun', join(sheriffModules, 'prettier', 'bin', 'prettier.cjs'), '--check', 'src/pages/base.astro'], app.dir);
    expect(local.code).toBe(1);
    expect(await formatStep.run(app, app.dir)).toEqual([{ file: 'src/pages/base.astro', text: 'prettier biçiminde değil' }]);
    await writeFile(join(app.dir, 'src/pages/base.astro'), await formatted(app, PAGE));
    expect((await runCommand(['bun', join(sheriffModules, 'prettier', 'bin', 'prettier.cjs'), '--check', 'src/pages/base.astro'], app.dir)).code).toBe(0);
  });

  it(
    "sorts with the app's own Tailwind, so the local Prettier and the referee agree on a class only a newer Tailwind knows",
    async () => {
      const app = await astroApp({ 'src/components/icon.astro': '<i></i>\n' });
      const profile = await appProfile(app);
      await writeFile(join(app.dir, '.prettierrc.json'), await settingsText(profile.prettier));
      await writeFile(join(app.dir, 'prettier-astro.mjs'), profile.astroSorter ?? '');
      await linked(
        app,
        LOCAL_PACKAGES.filter((name) => name !== 'tailwindcss'),
      );
      expect((await runCommand(['bun', 'add', '-d', '-E', 'tailwindcss@4.3.5'], app.dir)).code).toBe(0);
      const verdicts: { isLocalClean: boolean; isRefereeClean: boolean }[] = [];
      for (const classes of ['flex pbs-4', 'pbs-4 flex']) {
        await writeFile(join(app.dir, 'src/pages/base.astro'), `<div class="${classes}"></div>\n`);
        const local = await runCommand(['bun', join(sheriffModules, 'prettier', 'bin', 'prettier.cjs'), '--check', 'src/pages/base.astro'], app.dir);
        verdicts.push({ isLocalClean: local.code === 0, isRefereeClean: findingsOf(await formatStep.run(app, app.dir)).length === 0 });
      }
      expect(verdicts.map((verdict) => verdict.isLocalClean === verdict.isRefereeClean)).toEqual([true, true]);
      expect(verdicts.filter((verdict) => verdict.isLocalClean)).toHaveLength(1);
    },
    INSTALL_TIMEOUT,
  );

  it('fails a missing or changed sorter in config, and needs none without Tailwind', async () => {
    const app = await astroApp();
    const profile = await appProfile(app);
    expect(await astroSorterFindings(app, profile)).toEqual([
      { file: 'prettier-astro.mjs', text: "prettier-astro.mjs yok ya da sheriff'in ürettiğinden farklı; sheriff sync --write ile yeniden yazılır" },
    ]);
    await writeFile(join(app.dir, 'prettier-astro.mjs'), profile.astroSorter ?? '');
    expect(await astroSorterFindings(app, profile)).toEqual([]);
    await writeFile(join(app.dir, 'prettier-astro.mjs'), `${profile.astroSorter ?? ''}// changed\n`);
    expect(await astroSorterFindings(app, profile)).toHaveLength(1);
    const plain = makeApp(app.dir, { hasReact: false, dependencies: ['astro'] });
    expect((await appProfile(plain)).astroSorter).toBeNull();
  });
});

describe('the sorter file read by Tailwind 4.3.5 as one of the app’s sources', () => {
  it(
    'gives Tailwind’s own scanner no class in the sorter file, so the app’s compiled CSS does not change for it',
    async () => {
      const app = await astroApp();
      await writeFile(join(app.dir, 'prettier-astro.mjs'), (await appProfile(app)).astroSorter ?? '');
      expect((await runCommand(['bun', 'add', '-d', '-E', 'tailwindcss@4.3.5', '@tailwindcss/oxide@4.3.5'], app.dir)).code).toBe(0);
      await writeFile(join(app.dir, 'scan.mjs'), SCAN_SCRIPT);
      const { stdout } = await runCommand(['bun', 'scan.mjs'], app.dir);
      expect(JSON.parse(stdout)).toEqual([]);
    },
    INSTALL_TIMEOUT,
  );
});
