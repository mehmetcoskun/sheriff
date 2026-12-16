import { copyFile, mkdir, readFile } from 'node:fs/promises';
import { dirname, join, matchesGlob } from 'node:path';
import { describe, expect, it } from 'vitest';
import { isRecord, parseJsonc } from '#src/source/parse-jsonc';
import { TEST_CODE_FILE } from '#src/source/test-files';
import { configStep } from '#src/steps/config/config-step';
import type { App, StepOutcome } from '#src/types';
import { linkSheriff, linkTools, makeApp, makeProject } from './fixture';

const SHERIFF = join(import.meta.dirname, '..');
const PROFILE = '../node_modules/sheriff/oxlint.node.json';
const STRICT_TSCONFIG = JSON.stringify({ compilerOptions: { strict: true }, include: ['src'] });
const BASE_FILES = {
  '.oxlintrc.json': JSON.stringify({ extends: [PROFILE] }),
  '.prettierrc.mjs': "export { default } from 'sheriff/prettier';\n",
  'tsconfig.json': STRICT_TSCONFIG,
  'src/a.ts': 'export const a = 1;\n',
};

async function sheriffApp(files: Record<string, string>, overrides: Partial<App> = {}): Promise<App> {
  const root = await makeProject(Object.fromEntries(Object.entries({ ...BASE_FILES, ...files }).map(([path, text]) => [`app/${path}`, text])));
  await linkTools(root);
  await linkSheriff(root);
  return makeApp(join(root, 'app'), { hasReact: false, ...overrides });
}

async function run(app: App): Promise<{ texts: string[]; notes: string[] }> {
  const outcome: StepOutcome = await configStep.run(app, dirname(app.dir));
  if (Array.isArray(outcome) || 'reason' in outcome) throw new Error('config step always returns findings with notes');
  return { texts: outcome.findings.map((finding) => finding.text), notes: outcome.notes.map((note) => note.text) };
}

describe('configStep oxlint', () => {
  it('passes an app that extends the node profile and lists its own exception as a note', async () => {
    const config = { extends: [PROFILE], rules: { 'unicorn/no-null': 'off' } };
    expect(await run(await sheriffApp({ '.oxlintrc.json': JSON.stringify(config) }))).toEqual({
      texts: [],
      notes: ['istisna: unicorn/no-null = "off" (tüm dosyalar)'],
    });
  });

  it('fails the wrong profile, a loosened core rule and a source ignore pattern', async () => {
    const config = {
      extends: ['../node_modules/sheriff/oxlint.base.json'],
      ignorePatterns: ['src/legacy/**', 'src/gql/**'],
      overrides: [{ files: ['src/**/*.service.ts'], rules: { 'eslint/max-params': 'off', 'eslint/max-lines': ['error', { max: 400 }] } }],
    };
    const { texts } = await run(await sheriffApp({ '.oxlintrc.json': JSON.stringify(config) }));
    expect(texts).toEqual([
      expect.stringContaining('oxlint.node.json profilini göstermeli'),
      'ignorePatterns yalnız üretilmiş kodu dışlayabilir: src/legacy/**',
      'sheriff bu kuralı kendisi denetler, ayarı kaldır: eslint/max-params (src/**/*.service.ts)',
      'çekirdek kural gevşetilemez: eslint/max-lines (src/**/*.service.ts)',
    ]);
  });

  it("accepts the profile's own entity override repeated by the app, but not the same exception for other files", async () => {
    const entity = { files: ['src/**/*.entity.ts'], rules: { 'import/no-cycle': 'off' } };
    const wider = { files: ['src/**/*.ts'], rules: { 'import/no-cycle': 'off' } };
    expect((await run(await sheriffApp({ '.oxlintrc.json': JSON.stringify({ extends: [PROFILE], overrides: [entity] }) }))).texts).toEqual([]);
    expect((await run(await sheriffApp({ '.oxlintrc.json': JSON.stringify({ extends: [PROFILE], overrides: [wider] }) }))).texts).toEqual([
      'çekirdek kural gevşetilemez: import/no-cycle (src/**/*.ts)',
    ]);
    expect((await run(await sheriffApp({ '.oxlintrc.json': JSON.stringify({ extends: [PROFILE], rules: { 'max-params': ['error', 6] } }) }))).texts).toEqual([
      'sheriff bu kuralı kendisi denetler, ayarı kaldır: max-params (tüm dosyalar)',
    ]);
  });

  it('accepts a core rule repeated with the profile value, and fails a missing config', async () => {
    const config = { extends: [PROFILE], rules: { 'typescript/no-explicit-any': 'error' } };
    expect((await run(await sheriffApp({ '.oxlintrc.json': JSON.stringify(config) }))).texts).toEqual([]);
    const broken = await sheriffApp({ '.oxlintrc.json': '{ "extends": [' });
    expect((await run(broken)).texts).toEqual([expect.stringMatching(/^\.oxlintrc\.json bozuk JSONC: /)]);
  });

  it('lets a core rule be tightened, reads deny as error and tells same-named rules of other plugins apart', async () => {
    const rules = {
      'eslint/max-depth': ['error', 2],
      complexity: ['deny', 10],
      'eslint/no-nested-ternary': 'deny',
      'unicorn/no-nested-ternary': 'off',
      'eslint/max-lines': ['error', { max: 250, skipBlankLines: false, skipComments: true }],
    };
    const { texts, notes } = await run(await sheriffApp({ '.oxlintrc.json': JSON.stringify({ extends: [PROFILE], rules }) }));
    expect(texts).toEqual([]);
    expect(notes).toEqual([
      'istisna: eslint/max-depth = ["error",2] (tüm dosyalar)',
      'istisna: complexity = ["deny",10] (tüm dosyalar)',
      'istisna: unicorn/no-nested-ternary = "off" (tüm dosyalar)',
      'istisna: eslint/max-lines = ["error",{"max":250,"skipBlankLines":false,"skipComments":true}] (tüm dosyalar)',
    ]);
  });
});

describe('configStep oxlint limits', () => {
  it('fails a core rule turned off, any magic-number setting under either plugin name and a lowered category', async () => {
    const config = {
      extends: [PROFILE],
      categories: { correctness: 'off', pedantic: 'warn' },
      rules: { 'typescript/ban-ts-comment': 'off', 'typescript/no-magic-numbers': ['error', { ignore: [-1, 0, 1, 2, 100] }] },
    };
    const { texts, notes } = await run(await sheriffApp({ '.oxlintrc.json': JSON.stringify(config) }));
    expect(texts).toEqual([
      'çekirdek kural gevşetilemez: typescript/ban-ts-comment (tüm dosyalar)',
      'sheriff bu kuralı kendisi denetler, ayarı kaldır: typescript/no-magic-numbers (tüm dosyalar)',
      'kategori gevşetilemez: correctness = "off"',
    ]);
    expect(notes).toEqual(['istisna: kategori pedantic = "warn"']);
  });

  it('accepts only generated code in ignorePatterns, judged by path segments', async () => {
    const ignorePatterns = ['**/*.gen.ts', 'src/routeTree.gen.ts', 'src/gql/**', '**/__generated__/*.ts', 'src/not-generated/**', 'src/gql/legacy/a.ts'];
    const { texts } = await run(await sheriffApp({ '.oxlintrc.json': JSON.stringify({ extends: [PROFILE], ignorePatterns }) }));
    expect(texts).toEqual([
      'ignorePatterns yalnız üretilmiş kodu dışlayabilir: src/not-generated/**',
      'ignorePatterns yalnız üretilmiş kodu dışlayabilir: src/gql/legacy/a.ts',
    ]);
  });

  it('accepts the profile of another sheriff copy, such as a global install', async () => {
    const app = await sheriffApp({ '.oxlintrc.json': JSON.stringify({ extends: ['../other/sheriff/oxlint.node.json'] }) });
    const other = join(dirname(app.dir), 'other', 'sheriff');
    await mkdir(other, { recursive: true });
    await Promise.all(['package.json', 'oxlint.node.json', 'oxlint.base.json'].map((file) => copyFile(join(SHERIFF, file), join(other, file))));
    expect((await run(app)).texts).toEqual([]);
  });
});

describe('configStep prettier', () => {
  it('accepts the tailwind setting with a stylesheet', async () => {
    const prettier = "import sheriff from 'sheriff/prettier-tailwind';\n\nexport default { ...sheriff, tailwindStylesheet: './src/index.css' };\n";
    expect((await run(await sheriffApp({ '.prettierrc.mjs': prettier }))).texts).toEqual([]);
  });

  it('fails other keys, other config files and plugins installed in the app', async () => {
    const prettier = "import sheriff from 'sheriff/prettier';\n\nexport default { ...sheriff, printWidth: 80 };\n";
    const app = await sheriffApp(
      { '.prettierrc.mjs': prettier, 'prettier.config.js': 'export default {};\n' },
      { dependencies: ['prettier-plugin-tailwindcss', 'knip'] },
    );
    expect((await run(app)).texts).toEqual([
      'izin verilmeyen prettier ayarı: printWidth',
      'başka prettier ayarı olmamalı: prettier.config.js',
      'prettier-plugin-tailwindcss uygulamaya kurulmaz; sheriff kendisi getirir',
      'knip uygulamaya kurulmaz; sheriff kendisi getirir',
    ]);
  });
});

describe('configStep prettier shapes', () => {
  it('accepts the default import exported as is, and a relative path into a sheriff copy', async () => {
    const plain = "import config from 'sheriff/prettier';\n\nexport default config;\n";
    expect((await run(await sheriffApp({ '.prettierrc.mjs': plain }))).texts).toEqual([]);
    const relative = "export { default } from '../node_modules/sheriff/prettier/tailwind.mjs';\n";
    expect((await run(await sheriffApp({ '.prettierrc.mjs': relative }))).texts).toEqual([]);
  });

  it('fails a renamed export, a second spread and every other prettier config file', async () => {
    const renamed = "export { default as other } from 'sheriff/prettier';\n";
    const spreads = "import extra from './extra.mjs';\nimport config from 'sheriff/prettier';\n\nexport default { ...extra, ...config };\n";
    const shapes = await Promise.all([renamed, spreads].map(async (prettier) => (await run(await sheriffApp({ '.prettierrc.mjs': prettier }))).texts));
    expect(shapes).toEqual([[expect.stringContaining('kabul edilen biçimler')], [expect.stringContaining('kabul edilen biçimler')]]);
    const others = await sheriffApp({ '.prettierrc.ts': 'export default { semi: false };\n', '.prettierrc.cts': 'module.exports = {};\n' });
    expect((await run(others)).texts).toEqual(['başka prettier ayarı olmamalı: .prettierrc.cts', 'başka prettier ayarı olmamalı: .prettierrc.ts']);
  });
});

describe('configStep tsconfig', () => {
  it('fails each referenced project whose effective noImplicitAny is off', async () => {
    const app = await sheriffApp({
      'tsconfig.json': JSON.stringify({ files: [], references: [{ path: './tsconfig.app.json' }, { path: './tsconfig.node.json' }] }),
      'tsconfig.app.json': JSON.stringify({ compilerOptions: { strict: true }, include: ['src'] }),
      'tsconfig.node.json': JSON.stringify({ compilerOptions: { strict: true, noImplicitAny: false }, include: ['vite.config.ts'] }),
    });
    expect((await run(app)).texts).toEqual(['etkin noImplicitAny true olmalı (örtük any ve boş olabilecek değerler denetlenmeli)']);
  });

  it('takes strict from the compiler default when no option is set', async () => {
    const tsconfig = JSON.stringify({ include: ['src'] });
    expect((await run(await sheriffApp({ 'tsconfig.json': tsconfig }))).texts).toEqual([]);
  });

  it('asks for a tsconfig only when the app has TypeScript files, as the types step does', async () => {
    const withoutTsconfig = async (source: Record<string, string>): Promise<string[]> => {
      const files = { '.oxlintrc.json': BASE_FILES['.oxlintrc.json'], '.prettierrc.mjs': BASE_FILES['.prettierrc.mjs'], ...source };
      const root = await makeProject(Object.fromEntries(Object.entries(files).map(([path, text]) => [`app/${path}`, text])));
      await linkTools(root);
      await linkSheriff(root);
      return (await run(makeApp(join(root, 'app'), { hasReact: false }))).texts;
    };
    expect(await withoutTsconfig({ 'src/a.ts': 'export const a = 1;\n' })).toEqual(['tsconfig.json yok']);
    expect(await withoutTsconfig({ 'src/a.mjs': 'export const a = 1;\n' })).toEqual([]);
  });

  it('accepts the two options set without strict', async () => {
    const tsconfig = JSON.stringify({ compilerOptions: { strict: false, noImplicitAny: true, strictNullChecks: true }, include: ['src'] });
    expect((await run(await sheriffApp({ 'tsconfig.json': tsconfig }))).texts).toEqual([]);
  });
});

describe('configStep old tools', () => {
  it('lets only sheriff itself, known by its package name wherever it is checked out, carry knip, and no app carry jscpd or a Prettier plugin (KK 55)', async () => {
    const tools = { dependencies: ['knip', 'jscpd', 'prettier-plugin-tailwindcss'] };
    const sheriffCopy = await sheriffApp({ 'package.json': JSON.stringify({ name: 'sheriff' }) }, tools);
    expect((await run(sheriffCopy)).texts).toEqual([]);
    const shop = await sheriffApp({ 'package.json': JSON.stringify({ name: 'shop' }) }, tools);
    expect((await run(shop)).texts).toEqual([
      'knip uygulamaya kurulmaz; sheriff kendisi getirir',
      'jscpd uygulamaya kurulmaz; kopya kodu sheriff kendisi arar',
      'prettier-plugin-tailwindcss uygulamaya kurulmaz; sheriff kendisi getirir',
    ]);
    const plain = await sheriffApp(
      { 'package.json': JSON.stringify({ name: 'shop' }) },
      { dependencies: ['prettier', 'jscpd-badge', 'my-prettier-plugin-notes'] },
    );
    expect((await run(plain)).texts).toEqual([]);
  });

  it('knows a Prettier plugin by every way it is published (review 11)', async () => {
    const plugins = ['@prettier/plugin-xml', '@trivago/prettier-plugin-sort-imports', '@company/prettier-plugin', 'prettier-plugin-organize-imports'];
    const shop = await sheriffApp({ 'package.json': JSON.stringify({ name: 'shop' }) }, { dependencies: plugins });
    expect((await run(shop)).texts).toEqual(plugins.map((name) => `${name} uygulamaya kurulmaz; sheriff kendisi getirir`));
  });

  it('fails eslint packages and scripts, and a jest-expo preset that is only a comment', async () => {
    const jestConfig = "// preset: 'jest-expo'\nmodule.exports = { preset: 'react-native' };\n";
    const prettier = "import sheriff from 'sheriff/prettier-tailwind';\n\nexport default { ...sheriff, tailwindConfig: './tailwind.config.js' };\n";
    const app = await sheriffApp(
      { 'jest.config.js': jestConfig, '.prettierrc.mjs': prettier },
      { dependencies: ['expo', 'expo-dev-client', 'jest', 'jest-expo', 'eslint', 'eslint-config-expo'], scripts: { check: 'eslint . && tsc' } },
    );
    expect((await run(app)).texts).toEqual([
      'eslint kullanılmaz; paket kaldırılmalı: eslint',
      'eslint kullanılmaz; paket kaldırılmalı: eslint-config-expo',
      'eslint / expo lint kullanılmaz (betik check: eslint . && tsc)',
      'Expo uygulamasında jest, jest-expo preset ile çalışır',
    ]);
  });

  it('accepts an Expo app whose jest uses the jest-expo preset', async () => {
    const prettier = "import sheriff from 'sheriff/prettier-tailwind';\n\nexport default { ...sheriff, tailwindConfig: './tailwind.config.js' };\n";
    const manifest = JSON.stringify({ name: 'mobile', jest: { preset: 'jest-expo' } });
    const app = await sheriffApp({ '.prettierrc.mjs': prettier, 'package.json': manifest }, { dependencies: ['expo', 'expo-dev-client', 'jest', 'jest-expo'] });
    expect((await run(app)).texts).toEqual([]);
  });

  it('fails eslint and expo lint, and the Expo test setup outside jest-expo', async () => {
    const app = await sheriffApp(
      {
        'eslint.config.js': 'export default [];\n',
        '.maestro/flow.yaml': 'appId: x\n',
        '.prettierrc.mjs': "export { default } from 'sheriff/prettier-tailwind';\n",
      },
      { dependencies: ['expo', 'expo-dev-client', 'jest', '@testing-library/react-native'], scripts: { lint: 'expo lint' } },
    );
    expect((await run(app)).texts).toEqual([
      "Expo uygulamasında sheriff/prettier-tailwind + tailwindConfig: './tailwind.config.js' olmalı",
      'eslint kullanılmaz; lint sheriff ile oxlint',
      'eslint / expo lint kullanılmaz (betik lint: expo lint)',
      'Expo uygulamasında @testing-library/react-native kullanılmaz; test yalnız jest + jest-expo',
      'Expo uygulamasında jest, jest-expo preset ile çalışır',
      'Maestro testi kullanılmaz',
    ]);
  });
});

describe('Expo development build (R11.9)', () => {
  const prettier = "import sheriff from 'sheriff/prettier-tailwind';\n\nexport default { ...sheriff, tailwindConfig: './tailwind.config.js' };\n";

  it('passes a dev client with local platform builds, in any wording of the runner and with options', async () => {
    const scripts = { ios: 'expo run:ios', android: 'bunx expo run:android --variant release', start: 'expo start' };
    const app = await sheriffApp({ '.prettierrc.mjs': prettier }, { dependencies: ['expo', 'expo-dev-client'], scripts });
    expect((await run(app)).texts).toEqual([]);
    const withoutScripts = await sheriffApp({ '.prettierrc.mjs': prettier }, { dependencies: ['expo', 'expo-dev-client'] });
    expect((await run(withoutScripts)).texts).toEqual([]);
  });

  it('reads settings and runners before expo run (R12.3): APP_VARIANT=dev npx, bun x, pnpm dlx; echo is no build', async () => {
    const scripts = { ios: 'APP_VARIANT=dev npx --yes expo run:ios --device', android: 'bun x expo run:android' };
    const app = await sheriffApp({ '.prettierrc.mjs': prettier }, { dependencies: ['expo', 'expo-dev-client'], scripts });
    expect((await run(app)).texts).toEqual([]);
    const other = { ios: 'pnpm dlx expo run:ios', android: 'echo expo run:android' };
    const wrong = await sheriffApp({ '.prettierrc.mjs': prettier }, { dependencies: ['expo', 'expo-dev-client'], scripts: other });
    expect((await run(wrong)).texts).toEqual(['android betiği yerel derleme olmalı: expo run:android (şu an: echo expo run:android)']);
  });

  it('fails an Expo app without expo-dev-client and platform scripts that open Expo Go', async () => {
    const scripts = { ios: 'expo start --ios', android: 'expo run:androidx' };
    const app = await sheriffApp({ '.prettierrc.mjs': prettier }, { dependencies: ['expo'], scripts });
    expect((await run(app)).texts).toEqual([
      'Expo uygulaması geliştirme derlemesiyle çalışır: expo-dev-client bağımlılığı olmalı',
      'ios betiği yerel derleme olmalı: expo run:ios (şu an: expo start --ios)',
      'android betiği yerel derleme olmalı: expo run:android (şu an: expo run:androidx)',
    ]);
    const bare = await sheriffApp({}, { dependencies: ['react-native'], scripts });
    expect((await run(bare)).texts).toEqual([]);
  });
});

describe('oxlint.base.json test override', () => {
  it('covers exactly the files sheriff treats as test code, and keeps the 80-line function limit there', async () => {
    const profile = parseJsonc(await readFile(join(import.meta.dirname, '..', 'oxlint.base.json'), 'utf8'));
    const overrides = isRecord(profile) && Array.isArray(profile['overrides']) ? profile['overrides'] : [];
    const testOverride = overrides.find((override) => isRecord(override) && isRecord(override['rules']) && override['rules']['eslint/max-lines'] !== undefined);
    const globs = isRecord(testOverride) && Array.isArray(testOverride['files']) ? testOverride['files'].filter((glob) => typeof glob === 'string') : [];
    const paths = [
      'src/a.spec.tsx',
      'src/a.test.mjs',
      'src/a.e2e-spec.cts',
      'test/helper.ts',
      'src/__tests__/a.ts',
      'src/a.ts',
      'src/latest/a.ts',
      'src/contest.ts',
    ];
    for (const path of paths)
      expect(
        globs.some((glob) => matchesGlob(path, glob)),
        path,
      ).toBe(TEST_CODE_FILE.test(path));
    expect(isRecord(testOverride) && isRecord(testOverride['rules']) ? testOverride['rules']['eslint/max-lines-per-function'] : null).toBeUndefined();
  });
});
