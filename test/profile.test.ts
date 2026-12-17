import { mkdir, readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { appProfile } from '#src/profile/app-profile';
import { NODE_PROFILE, oxlintProfile, REACT_PROFILE } from '#src/profile/oxlint-profile';
import { sheriffVersion } from '#src/profile/tool-versions';
import { runCommand } from '#src/source/run-command';
import { makeApp, makeProject } from './fixture';

const SHERIFF_OXLINT = join(import.meta.dirname, '..', 'node_modules', '.bin', 'oxlint');
const NO_FACTS = { routeGlob: null, ignorePatterns: [], exceptions: [], hasEntities: true };

describe('oxlintProfile', () => {
  it('folds the base profile into the node and React profiles, with nothing left to extend', () => {
    const node = oxlintProfile({ profile: NODE_PROFILE, ...NO_FACTS });
    expect(node['extends']).toBeUndefined();
    expect(node['env']).toEqual({ node: true });
    expect(node['rules']).toMatchObject({ 'eslint/complexity': ['error', 15], 'typescript/no-floating-promises': 'error' });
    expect(node['overrides']).toContainEqual({ files: ['**/*.entity.ts'], rules: { 'import/no-cycle': 'off' } });
    const react = oxlintProfile({ profile: REACT_PROFILE, ...NO_FACTS });
    expect(react['plugins']).toEqual(['typescript', 'unicorn', 'oxc', 'import', 'react']);
    expect(react['rules']).toMatchObject({ 'react/rules-of-hooks': 'error', 'eslint/max-depth': ['error', 3] });
    expect(react['env']).toBeUndefined();
  });

  it("lets the router's folder off kebab-case and turns an exception off only in its files", () => {
    const exceptions = [{ rule: 'react/incompatible-library', files: ['src/a.tsx'], reason: 'compiler yok' }];
    const profile = oxlintProfile({ profile: REACT_PROFILE, routeGlob: 'src/routes/**', ignorePatterns: ['**/gql/**'], exceptions, hasEntities: false });
    expect(profile['ignorePatterns']).toEqual(['**/gql/**']);
    const overrides = profile['overrides'];
    expect(Array.isArray(overrides) ? overrides.slice(-2) : []).toEqual([
      { files: ['src/routes/**'], rules: { 'unicorn/filename-case': 'off' } },
      { files: ['src/a.tsx'], rules: { 'react/incompatible-library': 'off' } },
    ]);
  });

  it('reports the same diagnostics as the extends chain it replaces', async () => {
    const source = 'export function Bad(a: any) {\n  return a ? (a ? 1 : 2) : 3;\n}\n';
    const flat = oxlintProfile({ profile: NODE_PROFILE, ...NO_FACTS });
    const root = await makeProject({
      'flat/.oxlintrc.json': JSON.stringify(flat),
      'flat/src/BadName.ts': source,
      'chain/.oxlintrc.json': JSON.stringify({ extends: [join(import.meta.dirname, '..', NODE_PROFILE)] }),
      'chain/src/BadName.ts': source,
    });
    const lint = async (dir: string): Promise<string> =>
      (await runCommand([SHERIFF_OXLINT, '-c', '.oxlintrc.json', '--format', 'unix', 'src'], join(root, dir))).stdout;
    const flatOutput = await lint('flat');
    expect(flatOutput).toContain('no-explicit-any');
    expect(flatOutput).toContain('filename-case');
    expect(flatOutput).toBe(await lint('chain'));
  });
});

describe('oxlintProfile fidelity', () => {
  const overrideFiles = (profile: Record<string, unknown>): string[] =>
    (Array.isArray(profile['overrides']) ? profile['overrides'] : []).map((override: { files: string[] }) => override.files.join(','));

  it('keeps every key of the profile files it folds, and keeps the overrides in order: base, profile, router, exceptions', async () => {
    const files = [NODE_PROFILE, REACT_PROFILE, 'oxlint.base.json'];
    const keys = await Promise.all(files.map(async (file) => Object.keys(JSON.parse(await readFile(join(import.meta.dirname, '..', file), 'utf8')))));
    const folded = Object.keys(oxlintProfile({ profile: NODE_PROFILE, ...NO_FACTS }));
    expect(
      keys
        .flat()
        .filter((key) => key !== 'extends' && !folded.includes(key) && !Object.keys(oxlintProfile({ profile: REACT_PROFILE, ...NO_FACTS })).includes(key)),
    ).toEqual([]);
    const exceptions = [{ rule: 'eslint/no-console', files: ['src/cli.ts'], reason: 'CLI' }];
    const order = overrideFiles(oxlintProfile({ profile: NODE_PROFILE, routeGlob: 'src/routes/**', ignorePatterns: [], exceptions, hasEntities: true }));
    expect(order.slice(-3)).toEqual(['**/*.entity.ts', 'src/routes/**', 'src/cli.ts']);
    expect(order.indexOf('**/*.entity.ts')).toBeGreaterThan(0);
  });

  it('lets entity files off import cycles only in an app with an ORM that defines them', async () => {
    const entity = { files: ['**/*.entity.ts'], rules: { 'import/no-cycle': 'off' } };
    const dir = await makeProject({ 'src/a.ts': '' });
    expect((await appProfile(makeApp(dir, { hasReact: false }))).oxlint['overrides']).not.toContainEqual(entity);
    for (const orm of ['typeorm', '@mikro-orm/core']) {
      expect((await appProfile(makeApp(dir, { hasReact: false, dependencies: [orm] }))).oxlint['overrides']).toContainEqual(entity);
    }
  });

  it("lets off filename-case in TanStack's default routes folder or the one its Vite plugin names, not in every routes folder", async () => {
    const route = (glob: string) => ({ files: [glob], rules: { 'unicorn/filename-case': 'off' } });
    const plain = await makeProject({ 'src/a.ts': '' });
    const named = await makeProject({ 'vite.config.ts': "tanstackRouter({ target: 'react', routesDirectory: './src/screens/' })\n" });
    const tanstack = { hasReact: true, dependencies: ['react', '@tanstack/react-router'] };
    expect((await appProfile(makeApp(plain, tanstack))).oxlint['overrides']).toContainEqual(route('src/routes/**'));
    expect((await appProfile(makeApp(named, tanstack))).oxlint['overrides']).toContainEqual(route('src/screens/**'));
  });

  it('pins every package sheriff itself runs to an exact version', async () => {
    const manifest = JSON.parse(await readFile(join(import.meta.dirname, '..', 'package.json'), 'utf8'));
    expect(Object.entries(manifest.dependencies).filter(([, spec]) => !/^\d+\.\d+\.\d+$/.test(String(spec)))).toEqual([]);
  });
});

describe('appProfile', () => {
  it('names the Tailwind 4 stylesheet that imports Tailwind and keeps the plugins in load order', async () => {
    const root = await makeProject({
      'web/package.json': JSON.stringify({ dependencies: { astro: '5', tailwindcss: '^4.1.0' } }),
      'web/src/styles/global.css': "@import 'tailwindcss/theme.css' layer(theme);\n",
      'web/src/styles/other.css': 'a { color: red; }\n',
      'web/src/pages/index.astro': '---\n---\n',
    });
    const profile = await appProfile(makeApp(join(root, 'web'), { hasReact: false, dependencies: ['astro', 'tailwindcss'] }));
    expect(profile.problems).toEqual([]);
    expect(profile.prettier).toMatchObject({
      plugins: ['@ianvs/prettier-plugin-sort-imports', 'prettier-plugin-astro', './prettier-astro.mjs', 'prettier-plugin-tailwindcss'],
      tailwindStylesheet: './src/styles/global.css',
      overrides: [{ files: '*.astro', options: { parser: 'astro-sorted' } }],
    });
    expect(profile.tools.map((tool) => tool.name)).toEqual([
      'oxlint',
      'oxlint-tsgolint',
      'prettier',
      '@ianvs/prettier-plugin-sort-imports',
      'prettier-plugin-astro',
      '@astrojs/compiler-rs',
      'prettier-plugin-tailwindcss',
    ]);
    expect(profile.tools[0]?.version).toBe(sheriffVersion('oxlint'));
  });

  it('keeps the stylesheet the app already names among several, and asks for one when nothing tells them apart', async () => {
    const files = {
      'web/package.json': JSON.stringify({ dependencies: { tailwindcss: '4' } }),
      'web/src/a.css': "@import 'tailwindcss';\n",
      'web/src/b.css': '@import "tailwindcss";\n',
    };
    const app = async (extra: Record<string, string>) => {
      const root = await makeProject({ ...files, ...extra });
      return appProfile(makeApp(join(root, 'web'), { dependencies: ['tailwindcss'] }));
    };
    const chosen = await app({
      'web/.prettierrc.mjs': "import t from 'sheriff/prettier-tailwind';\nexport default { ...t, tailwindStylesheet: './src/b.css' };\n",
    });
    expect(chosen.prettier['tailwindStylesheet']).toBe('./src/b.css');
    const unclear = await app({});
    expect(unclear.prettier['tailwindStylesheet']).toBeUndefined();
    expect(unclear.problems).toEqual(["Tailwind stil dosyası (@import 'tailwindcss') belirsiz (src/a.css, src/b.css); ayarda biri yazılı olmalı"]);
  });

  it('uses the config file for Tailwind 3 and leaves out sheriff.json patterns written for another app', async () => {
    const root = await makeProject({ 'mobile/package.json': '{"devDependencies":{"tailwindcss":"^3.4"}}', 'mobile/tailwind.config.js': '' });
    const app = makeApp(join(root, 'mobile'), { dependencies: ['tailwindcss'], ignore: ['**/gql/**', 'backend/schema.gql', 'src/legacy/**'] });
    await mkdir(join(root, 'mobile', 'src'));
    const profile = await appProfile(app);
    expect(profile.prettier['tailwindConfig']).toBe('./tailwind.config.js');
    expect(profile.oxlint['ignorePatterns']).toEqual(['**/gql/**', 'src/legacy/**', '**/*.vue', '**/*.svelte']);
    expect(profile.prettierIgnore).toBe('**/gql/**\nsrc/legacy/**\n');
    expect(profile.scripts).toEqual({ lint: 'oxlint --type-aware --deny-warnings .', format: 'prettier --write .' });
  });
});
