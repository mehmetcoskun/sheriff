import { readFile, rm, writeFile } from 'node:fs/promises';
import { dirname, join, matchesGlob } from 'node:path';
import { describe, expect, it } from 'vitest';
import { isRecord, parseJsonc, type JsonValue } from '#src/source/parse-jsonc';
import { runCommand } from '#src/source/run-command';
import { TEST_CODE_FILE } from '#src/source/test-files';
import { configStep } from '#src/steps/config/config-step';
import type { App, StepOutcome } from '#src/types';
import { linkSheriff, linkTools, makeApp, makeProject, pinnedTools, writeProfile } from './fixture';

type JsonObject = { [key: string]: JsonValue };

const STRICT_TSCONFIG = JSON.stringify({ compilerOptions: { strict: true }, include: ['src'] });
const manifest = (name: string, extra: JsonObject = {}): string => JSON.stringify({ name, ...extra, devDependencies: { ...pinnedTools(), typescript: '6' } });
const BASE_FILES = { 'package.json': manifest('shop'), 'tsconfig.json': STRICT_TSCONFIG, 'src/a.ts': 'export const a = 1;\n' };
const TAILWIND_TOOLS = pinnedTools(['oxlint', 'oxlint-tsgolint', 'prettier', '@ianvs/prettier-plugin-sort-imports', 'prettier-plugin-tailwindcss']);
const EXPO_MANIFEST = JSON.stringify({
  name: 'mobile',
  jest: { preset: 'jest-expo' },
  devDependencies: { ...TAILWIND_TOOLS, typescript: '6', tailwindcss: '^3.4' },
});
const EXPO_FILES = { 'package.json': EXPO_MANIFEST, 'tailwind.config.js': 'module.exports = {};\n' };
const EXPO = ['expo', 'expo-dev-client', 'jest', 'jest-expo', 'tailwindcss'];

// An app as `sheriff sync --write` leaves it; `kept` names the settings files the test writes itself.
async function sheriffApp(files: Record<string, string>, overrides: Partial<App> = {}, kept: string[] = []): Promise<App> {
  const root = await makeProject(Object.fromEntries(Object.entries({ ...BASE_FILES, ...files }).map(([path, text]) => [`app/${path}`, text])));
  await linkTools(root);
  await linkSheriff(root);
  const app = makeApp(join(root, 'app'), { hasReact: false, ...overrides });
  await writeProfile(app, kept);
  return app;
}

async function run(app: App): Promise<{ texts: string[]; notes: string[] }> {
  const outcome: StepOutcome = await configStep.run(app, dirname(app.dir));
  if (Array.isArray(outcome) || 'reason' in outcome) throw new Error('config step always returns findings with notes');
  return { texts: outcome.findings.map((finding) => finding.text), notes: outcome.notes.map((note) => note.text) };
}

async function readObject(app: App, file: string): Promise<JsonObject> {
  const value = parseJsonc(await readFile(join(app.dir, file), 'utf8'));
  return isRecord(value) ? value : {};
}

async function edit(app: App, file: string, change: (value: JsonObject) => JsonObject): Promise<void> {
  await writeFile(join(app.dir, file), JSON.stringify(change(await readObject(app, file))));
}

function objectOf(value: JsonValue | undefined): JsonObject {
  return isRecord(value) ? value : {};
}

function listOf(value: JsonValue | undefined): JsonValue[] {
  return Array.isArray(value) ? value : [];
}

describe('configStep generated settings', () => {
  it('passes the generated settings, however they are spaced or their keys ordered', async () => {
    const app = await sheriffApp({});
    expect(await run(app)).toEqual({ texts: [], notes: [] });
    await edit(app, '.oxlintrc.json', (value) => Object.fromEntries(Object.entries(value).reverse()));
    expect((await run(app)).texts).toEqual([]);
  });

  it('fails the old one-line layout: an extends that misses every rule, no generated Prettier file, the old one beside it', async () => {
    const files = {
      '.oxlintrc.json': JSON.stringify({ extends: ['../node_modules/sheriff/oxlint.node.json'] }),
      '.prettierrc.mjs': "export { default } from 'sheriff/prettier';\n",
    };
    const { texts } = await run(await sheriffApp(files, {}, ['.oxlintrc.json', '.prettierrc.json']));
    expect(texts).toContain('extends kullanılmaz; ayar bağımsız ve tam olmalı');
    expect(texts).toContain('gevşetilmiş kural: eslint/complexity (ayarda yok)');
    expect(texts).toContain('.prettierrc.json yok; sheriff sync --write ile üretilir');
    expect(texts).toContain("ikinci ayar kaynağı: .prettierrc.mjs; ayar yalnız .prettierrc.json ve .oxlintrc.json'de");
  });

  it('names a loosened, a changed and an added rule, an override that turns a rule off and one that is missing', async () => {
    const app = await sheriffApp({});
    await edit(app, '.oxlintrc.json', (value) => {
      const rules = { ...objectOf(value['rules']), 'eslint/complexity': ['error', 20], 'eslint/max-depth': ['error', 2], 'unicorn/no-null': 'error' };
      const overrides = [...listOf(value['overrides']).slice(1), { files: ['src/legacy/**'], rules: { 'typescript/no-explicit-any': 'off' } }];
      return { ...value, rules, overrides };
    });
    expect((await run(app)).texts).toEqual([
      'gevşetilmiş kural: eslint/complexity',
      'kural profilden farklı: eslint/max-depth',
      'profilde olmayan kural: unicorn/no-null',
      expect.stringMatching(/^override eksik: \*\*\/\*\.test\.ts, /),
      'gevşetilmiş kural: typescript/no-explicit-any (src/legacy/**)',
    ]);
  });

  it('fails any other key apart from the profile, in either file', async () => {
    const app = await sheriffApp({});
    await edit(app, '.oxlintrc.json', (value) => ({ ...value, categories: { correctness: 'warn' }, ignorePatterns: ['src/**'] }));
    await edit(app, '.prettierrc.json', (value) => ({ ...value, printWidth: 80, semi: false }));
    expect((await run(app)).texts).toEqual([
      'ayar profilden farklı: categories',
      'ayar profilden farklı: ignorePatterns',
      'prettier ayarı profilden farklı: printWidth',
      'prettier ayarı profilden farklı: semi',
    ]);
  });
});

describe('configStep Tailwind path', () => {
  const tailwind = { dependencies: ['tailwindcss'] };
  const files = {
    'package.json': JSON.stringify({ name: 'web', devDependencies: { ...TAILWIND_TOOLS, typescript: '6', tailwindcss: '^4.1.0' } }),
    'src/styles/theme.css': "@import 'tailwindcss';\n",
    'src/styles/print.css': '@media print { a { color: black; } }\n',
  };

  it('accepts the stylesheet that imports Tailwind and fails one that does not', async () => {
    const app = await sheriffApp(files, tailwind);
    expect((await readObject(app, '.prettierrc.json'))['tailwindStylesheet']).toBe('./src/styles/theme.css');
    expect((await run(app)).texts).toEqual([]);
    await edit(app, '.prettierrc.json', (value) => ({ ...value, tailwindStylesheet: './src/styles/print.css' }));
    expect((await run(app)).texts).toEqual(['prettier ayarı profilden farklı: tailwindStylesheet']);
  });

  it('says why when no stylesheet can be named', async () => {
    const app = await sheriffApp({ ...files, 'src/styles/theme.css': 'a {}\n' }, tailwind);
    expect((await run(app)).texts).toEqual(["Tailwind stil dosyası (@import 'tailwindcss') bulunamadı"]);
  });

  it('reads only a real import: one inside a CSS comment or a string does not count', async () => {
    const app = await sheriffApp(
      { ...files, 'src/styles/theme.css': "/* @import 'tailwindcss'; */\na::after { content: \"@import 'tailwindcss'\"; }\n" },
      tailwind,
    );
    expect((await run(app)).texts).toEqual(["Tailwind stil dosyası (@import 'tailwindcss') bulunamadı"]);
  });

  it.each([
    ['a semicolon inside a string', 'a::after { content: "; @import \'tailwindcss\';"; }\n'],
    ['an escaped quote inside a string', 'a::after { content: "\\"; @import \'tailwindcss\';"; }\n'],
    ['url(), which Tailwind leaves to the browser', "@import url('tailwindcss');\n@import url(tailwindcss);\n"],
    ['a comment that closes later', "/* ; */ a { b: c } /* @import 'tailwindcss'; */\n"],
  ])('finds no Tailwind import in %s (S2)', async (_form, css) => {
    const app = await sheriffApp({ ...files, 'src/styles/theme.css': css }, tailwind);
    expect((await run(app)).texts).toEqual(["Tailwind stil dosyası (@import 'tailwindcss') bulunamadı"]);
  });

  it.each([
    ['after a rule', 'a { color: red; }\n@import "tailwindcss/theme.css" layer(theme);\n'],
    ['after a comment', "/* base */ @import 'tailwindcss';\n"],
    ['with a comment before its target', "@import /* layer */ 'tailwindcss';\n"],
    ['in a nested block, which Tailwind loads too', "@media print { @import 'tailwindcss'; }\n"],
  ])('finds a real top-level Tailwind import %s (S2)', async (_form, css) => {
    const app = await sheriffApp({ ...files, 'src/styles/theme.css': css }, tailwind);
    expect((await readObject(app, '.prettierrc.json'))['tailwindStylesheet']).toBe('./src/styles/theme.css');
    expect((await run(app)).texts).toEqual([]);
  });

  it('says so when the declared Tailwind version is no range, such as latest or a catalog, and none is installed', async () => {
    for (const range of ['latest', 'catalog:']) {
      const manifestText = JSON.stringify({ name: 'web', devDependencies: { ...TAILWIND_TOOLS, typescript: '6', tailwindcss: range } });
      const app = await sheriffApp({ ...files, 'package.json': manifestText }, tailwind);
      expect((await run(app)).texts).toEqual([`Tailwind sürümü okunamıyor (${range}); kurulu tailwindcss de yok`]);
    }
  });
});

describe('configStep second sources and local tools', () => {
  it('fails every other place a setting is read from, nested or in package.json', async () => {
    const app = await sheriffApp({
      'package.json': manifest('shop', { prettier: { semi: false } }),
      'src/legacy/.prettierrc': '{}\n',
      'src/legacy/.oxlintrc.json': '{}\n',
      'oxlint.config.ts': 'export default {};\n',
    });
    expect((await run(app)).texts).toEqual([
      "ikinci ayar kaynağı: oxlint.config.ts; ayar yalnız .prettierrc.json ve .oxlintrc.json'de",
      "ikinci ayar kaynağı: src/legacy/.oxlintrc.json; ayar yalnız .prettierrc.json ve .oxlintrc.json'de",
      "ikinci ayar kaynağı: src/legacy/.prettierrc; ayar yalnız .prettierrc.json ve .oxlintrc.json'de",
      "ikinci ayar kaynağı: package.json#prettier; ayar yalnız .prettierrc.json ve .oxlintrc.json'de",
    ]);
  });

  it('does not count a setting git still tracks but the working tree has already deleted, as sync leaves it before the commit', async () => {
    const app = await sheriffApp({ '.prettierrc.mjs': 'export default {};\n' });
    await runCommand(['git', 'add', '-A'], app.dir);
    expect((await run(app)).texts).toContain("ikinci ayar kaynağı: .prettierrc.mjs; ayar yalnız .prettierrc.json ve .oxlintrc.json'de");
    await rm(join(app.dir, '.prettierrc.mjs'));
    expect((await run(app)).texts).not.toContain("ikinci ayar kaynağı: .prettierrc.mjs; ayar yalnız .prettierrc.json ve .oxlintrc.json'de");
  });

  it('fails an .eslintignore or .oxlintignore, which would narrow the local lint, at any depth', async () => {
    const app = await sheriffApp({ '.eslintignore': 'src/a.ts\n', 'src/.oxlintignore': '*.ts\n' });
    expect((await run(app)).texts).toEqual([
      "ikinci ayar kaynağı: .eslintignore; ayar yalnız .prettierrc.json ve .oxlintrc.json'de",
      "ikinci ayar kaynağı: src/.oxlintignore; ayar yalnız .prettierrc.json ve .oxlintrc.json'de",
    ]);
  });

  it('fails a file git tracks but the app ignores, which the local lint would skip while sheriff lints it', async () => {
    const app = await sheriffApp({ '.gitignore': 'src/tmp.ts\n', 'src/tmp.ts': 'export const tmp = 1;\n' });
    await runCommand(['git', 'add', '-f', 'app/src/tmp.ts'], dirname(app.dir));
    expect((await run(app)).texts).toEqual([
      "kapsam çelişkisi: git bu dosyayı izliyor ama ignore dışlıyor; yerel lint atlar, sheriff denetler. Dosyayı ignore listesinden çıkar ya da git'ten kaldır",
    ]);
    const clean = await sheriffApp({ '.gitignore': 'src/tmp.ts\n', 'src/tmp.ts': 'export const tmp = 1;\n' });
    expect((await run(clean)).texts).toEqual([]);
  });

  it('names a scope conflict only for a file lint or Prettier reads, not a forced .gitkeep or image (S2)', async () => {
    const app = await sheriffApp({ '.gitignore': 'logs/\n*.png\ndocs/\n', 'logs/.gitkeep': '', 'assets/logo.png': 'png', 'docs/notes.md': '# Notes\n' });
    await runCommand(['git', 'add', '-f', 'app/logs/.gitkeep', 'app/assets/logo.png', 'app/docs/notes.md'], dirname(app.dir));
    const outcome = await configStep.run(app, dirname(app.dir));
    if (Array.isArray(outcome) || 'reason' in outcome) throw new Error('config step always returns findings with notes');
    const conflicts = outcome.findings.filter((finding) => finding.text.startsWith('kapsam çelişkisi'));
    expect(conflicts.map((finding) => finding.file)).toEqual(['docs/notes.md']);
  });

  it('fails a tool the app does not install and one its lockfile holds in another version', async () => {
    const tools = pinnedTools();
    const { prettier: _prettier, ...rest } = tools;
    const lock = {
      lockfileVersion: 1,
      workspaces: {},
      packages: { oxlint: ['oxlint@1.0.0', '', {}, 'sha'], 'oxlint-tsgolint': [`oxlint-tsgolint@${tools['oxlint-tsgolint'] ?? ''}`] },
    };
    const app = await sheriffApp({ 'package.json': JSON.stringify({ name: 'shop', devDependencies: rest }), 'bun.lock': JSON.stringify(lock) });
    expect((await run(app)).texts).toEqual([
      'yerel paket eksik: prettier (sheriff sync --write)',
      'yerel paket eksik: typescript (sheriff sync --write)',
      `kilitte farklı araç sürümü: oxlint oxlint@1.0.0 (sheriff oxlint@${tools['oxlint'] ?? ''}; sheriff sync --write)`,
      'kilitte bulunamadı: @ianvs/prettier-plugin-sort-imports (sheriff sync --write)',
    ]);
  });
});

describe('configStep setting sources by name and place', () => {
  it('fails a package.json#prettier at any depth and a setting git ignores but the tool reads on disk; a backup copy is no setting', async () => {
    const app = await sheriffApp({
      'src/package.json': JSON.stringify({ prettier: { printWidth: 42 } }),
      '.gitignore': 'src/local/.prettierrc\nbuild/\n',
      'src/local/.prettierrc': '{}\n',
      'build/.prettierrc': '{}\n',
      '.prettierrc.json.backup': '{}\n',
    });
    expect((await run(app)).texts).toEqual([
      "ikinci ayar kaynağı: src/local/.prettierrc; ayar yalnız .prettierrc.json ve .oxlintrc.json'de",
      "ikinci ayar kaynağı: src/package.json#prettier; ayar yalnız .prettierrc.json ve .oxlintrc.json'de",
    ]);
  });
});

describe('configStep tools, scripts and ignore list', () => {
  it('counts a tool only in devDependencies, pinned exactly, and locked under its own name in that version', async () => {
    const { prettier = '', oxlint = '', ...rest } = pinnedTools();
    const lock = { lockfileVersion: 1, workspaces: {}, packages: { prettier: [`evil-prettier@${prettier}`] } };
    const app = await sheriffApp({
      'package.json': JSON.stringify({ name: 'shop', devDependencies: { ...rest, prettier, typescript: '6' }, peerDependencies: { oxlint } }),
      'bun.lock': JSON.stringify(lock),
    });
    expect((await run(app)).texts).toEqual([
      'yerel paket eksik: oxlint, devDependencies içinde olmalı (sheriff sync --write)',
      'kilitte bulunamadı: oxlint-tsgolint (sheriff sync --write)',
      `kilitte farklı araç sürümü: prettier evil-prettier@${prettier} (sheriff prettier@${prettier}; sheriff sync --write)`,
      'kilitte bulunamadı: @ianvs/prettier-plugin-sort-imports (sheriff sync --write)',
    ]);
  });

  it('fails a tool written as a range, a changed lint or format script and an ignore list apart from the generated one', async () => {
    const tools = { ...pinnedTools(), oxlint: `^${pinnedTools()['oxlint'] ?? ''}` };
    const app = await sheriffApp({ 'package.json': JSON.stringify({ name: 'shop', devDependencies: { ...tools, typescript: '6' } }) });
    const manifestPath = join(app.dir, 'package.json');
    const manifestValue: JsonObject = JSON.parse(await readFile(manifestPath, 'utf8'));
    await writeFile(
      manifestPath,
      JSON.stringify({ ...manifestValue, devDependencies: { ...tools, typescript: '6' }, scripts: { lint: 'echo ok', format: 'prettier --write .' } }),
    );
    await writeFile(join(app.dir, '.prettierignore'), '**/*\n');
    expect((await run(app)).texts).toEqual([
      `araç sürümü tam yazılmalı: oxlint ${tools.oxlint} (sheriff ${pinnedTools()['oxlint'] ?? ''}; sheriff sync --write)`,
      'yerel betik profilden farklı: lint = "echo ok" (sheriff: "oxlint --type-aware --deny-warnings ."; sheriff sync --write)',
      '.prettierignore profilden farklı (sheriff sync --write)',
    ]);
  });
});

describe('configStep exact content', () => {
  it('fails a key set to null that the profile does not have, and a rule written under another plugin name', async () => {
    const app = await sheriffApp({});
    await edit(app, '.prettierrc.json', (value) => ({ ...value, foo: null }));
    await edit(app, '.oxlintrc.json', (value) => {
      const { 'typescript/no-explicit-any': any = 'error', ...rules } = objectOf(value['rules']);
      return { ...value, rules: { ...rules, '@typescript-eslint/no-explicit-any': any } };
    });
    expect((await run(app)).texts).toEqual([
      'gevşetilmiş kural: typescript/no-explicit-any (ayarda yok)',
      'profilde olmayan kural: @typescript-eslint/no-explicit-any',
      'prettier ayarı profilden farklı: foo',
    ]);
  });
});

describe('configStep lint exceptions', () => {
  const REACT_FILES = { 'src/a.tsx': 'export const a = 1;\n', 'src/app/[id]/page.tsx': 'export const page = 1;\n' };
  const reason = 'React Compiler kullanılmıyor';

  it('writes a narrow exception into the profile, escapes a file name that reads as a pattern, and lists it with its reason', async () => {
    const exception = { rule: 'react/incompatible-library', files: ['src/a.tsx', 'src/app/[id]/page.tsx'], reason };
    const app = await sheriffApp(REACT_FILES, { hasReact: true, lintExceptions: [exception] });
    const overrides = listOf((await readObject(app, '.oxlintrc.json'))['overrides']);
    expect(overrides.at(-1)).toEqual({ files: ['src/a.tsx', String.raw`src/app/\[id\]/page.tsx`], rules: { 'react/incompatible-library': 'off' } });
    expect(await run(app)).toEqual({ texts: [], notes: [`istisna: react/incompatible-library (src/a.tsx, src/app/[id]/page.tsx): ${reason}`] });
  });

  it('fails a core rule however it is spelled, and a rule that is not written as oxlint names it or is not on in the profile', async () => {
    const core = [
      'no-explicit-any',
      'typescript-eslint/no-explicit-any',
      '@typescript-eslint/no-explicit-any',
      'filename-case',
      'eslint-plugin-unicorn/filename-case',
      'import/no-cycle',
      'eslint/max-params',
      'react/rules-of-hooks',
      'rules-of-hooks',
    ];
    const unknown = ['no-debugger', 'Eslint/No-Console', 'foo/bar', 'unicorn/no-null'];
    const lintExceptions = [...core, ...unknown].map((rule) => ({ rule, files: ['src/a.tsx'], reason }));
    const app = await sheriffApp(REACT_FILES, { hasReact: true, lintExceptions });
    expect(listOf((await readObject(app, '.oxlintrc.json'))['overrides']).some((override) => JSON.stringify(override).includes('src/a.tsx'))).toBe(false);
    expect((await run(app)).texts).toEqual([
      ...core.map((rule) => `çekirdek kural istisna olamaz: ${rule}`),
      ...unknown.map((rule) => `istisna kuralı profilde açık değil ya da oxlint'in yazımında değil (eklenti/ad): ${rule}`),
    ]);
  });

  it("fails a file that is not one of the app's checked files: a pattern, a folder, an absolute or outside path, a missing file", async () => {
    const app = await sheriffApp(REACT_FILES, { hasReact: true, lintExceptions: [] });
    const files = ['src/**/*.tsx', 'src', 'src/', join(app.dir, 'src/a.tsx'), '../app/src/a.tsx', 'src/gone.tsx'];
    app.lintExceptions = [{ rule: 'react/incompatible-library', files, reason }];
    await writeProfile(app);
    expect(listOf((await readObject(app, '.oxlintrc.json'))['overrides']).some((override) => JSON.stringify(override).includes('incompatible'))).toBe(false);
    expect((await run(app)).texts).toEqual(files.map((file) => `istisna dosyası uygulamanın denetlenen dosyalarından biri değil: ${file}`));
  });

  it('fails an incompatible-library exception when the app has React Compiler, where the rule is the point', async () => {
    const lintExceptions = [{ rule: 'react/incompatible-library', files: ['src/a.tsx'], reason }];
    const app = await sheriffApp(REACT_FILES, { hasReact: true, lintExceptions, dependencies: ['react', 'babel-plugin-react-compiler'] });
    expect((await run(app)).texts).toEqual(['React Compiler kurulu (babel-plugin-react-compiler); react/incompatible-library istisnası verilmez']);
  });
});

describe('configStep exception messages (S2)', () => {
  const reason = 'React Compiler kullanılmıyor';
  const files = { 'src/a.tsx': 'export const a = 1;\n', 'docs/notes.md': '# Notes\n' };

  it('lists only an exception that stands as a note; a broken one is red and nothing else', async () => {
    const lintExceptions = [{ rule: 'foo/bar', files: ['src/a.tsx'], reason }];
    const app = await sheriffApp(files, { hasReact: true, lintExceptions });
    expect(await run(app)).toEqual({ texts: ["istisna kuralı profilde açık değil ya da oxlint'in yazımında değil (eklenti/ad): foo/bar"], notes: [] });
  });

  it('says a file the lint never reads cannot carry an exception', async () => {
    const lintExceptions = [{ rule: 'react/incompatible-library', files: ['docs/notes.md'], reason }];
    const app = await sheriffApp(files, { hasReact: true, lintExceptions });
    expect((await run(app)).texts).toEqual(['istisna dosyası lint edilmiyor (yalnız JS/TS/Astro): docs/notes.md']);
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

  it('asks for a tsconfig and TypeScript only when the app has TypeScript files, as the types step does', async () => {
    const withoutTsconfig = async (source: Record<string, string>): Promise<string[]> => {
      const root = await makeProject(
        Object.fromEntries(Object.entries({ 'package.json': manifest('shop'), ...source }).map(([path, text]) => [`app/${path}`, text])),
      );
      await linkTools(root);
      await linkSheriff(root);
      const app = makeApp(join(root, 'app'), { hasReact: false });
      await writeProfile(app);
      return (await run(app)).texts;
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
  it('lets only sheriff itself, known by its package name wherever it is checked out, carry knip, and no app carry jscpd', async () => {
    const tools = { dependencies: ['knip', 'jscpd', 'prettier-plugin-tailwindcss'] };
    const sheriffCopy = await sheriffApp({ 'package.json': manifest('sheriff') }, tools);
    expect((await run(sheriffCopy)).texts).toEqual([]);
    const shop = await sheriffApp({}, tools);
    expect((await run(shop)).texts).toEqual([
      'knip uygulamaya kurulmaz; sheriff kendisi getirir',
      'jscpd uygulamaya kurulmaz; kopya kodu sheriff kendisi arar',
    ]);
  });

  it('fails eslint packages and scripts, and a jest-expo preset that is only a comment', async () => {
    const jestConfig = "// preset: 'jest-expo'\nmodule.exports = { preset: 'react-native' };\n";
    const app = await sheriffApp(
      { ...EXPO_FILES, 'package.json': EXPO_MANIFEST.replace('"jest":{"preset":"jest-expo"},', ''), 'jest.config.js': jestConfig },
      { dependencies: [...EXPO, 'eslint', 'eslint-config-expo'], scripts: { check: 'eslint . && tsc' } },
    );
    expect((await run(app)).texts).toEqual([
      'eslint kullanılmaz; paket kaldırılmalı: eslint',
      'eslint kullanılmaz; paket kaldırılmalı: eslint-config-expo',
      'eslint / expo lint kullanılmaz (betik check: eslint . && tsc)',
      'Expo uygulamasında jest, jest-expo preset ile çalışır',
    ]);
  });

  it('accepts an Expo app whose jest uses the jest-expo preset and whose Tailwind reads its config file', async () => {
    const app = await sheriffApp(EXPO_FILES, { dependencies: EXPO });
    expect((await readObject(app, '.prettierrc.json'))['tailwindConfig']).toBe('./tailwind.config.js');
    expect((await run(app)).texts).toEqual([]);
  });

  it('fails eslint and expo lint, the Expo test setup outside jest-expo, and an Expo app without Tailwind', async () => {
    const app = await sheriffApp(
      { ...EXPO_FILES, 'eslint.config.js': 'export default [];\n', '.maestro/flow.yaml': 'appId: x\n' },
      { dependencies: ['expo', 'expo-dev-client', 'jest', '@testing-library/react-native'], scripts: { lint: 'expo lint' } },
    );
    expect((await run(app)).texts).toEqual([
      "Expo uygulamasında Tailwind tailwindConfig: './tailwind.config.js' olmalı",
      'eslint kullanılmaz; lint sheriff ile oxlint',
      'eslint / expo lint kullanılmaz (betik lint: expo lint)',
      'Expo uygulamasında @testing-library/react-native kullanılmaz; test yalnız jest + jest-expo',
      'Maestro testi kullanılmaz',
    ]);
  });
});

describe('Expo development build (R11.9)', () => {
  it('passes a dev client with local platform builds, in any wording of the runner and with options', async () => {
    const scripts = { ios: 'expo run:ios', android: 'bunx expo run:android --variant release', start: 'expo start' };
    expect((await run(await sheriffApp(EXPO_FILES, { dependencies: EXPO, scripts }))).texts).toEqual([]);
    expect((await run(await sheriffApp(EXPO_FILES, { dependencies: EXPO }))).texts).toEqual([]);
  });

  it('reads settings and runners before expo run (R12.3): APP_VARIANT=dev npx, bun x, pnpm dlx; echo is no build', async () => {
    const scripts = { ios: 'APP_VARIANT=dev npx --yes expo run:ios --device', android: 'bun x expo run:android' };
    expect((await run(await sheriffApp(EXPO_FILES, { dependencies: EXPO, scripts }))).texts).toEqual([]);
    const other = { ios: 'pnpm dlx expo run:ios', android: 'echo expo run:android' };
    const wrong = await sheriffApp(EXPO_FILES, { dependencies: EXPO, scripts: other });
    expect((await run(wrong)).texts).toEqual(['android betiği yerel derleme olmalı: expo run:android (şu an: echo expo run:android)']);
  });

  it('fails an Expo app without expo-dev-client and platform scripts that open Expo Go', async () => {
    const scripts = { ios: 'expo start --ios', android: 'expo run:androidx' };
    const app = await sheriffApp(EXPO_FILES, { dependencies: ['expo', 'jest', 'jest-expo', 'tailwindcss'], scripts });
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
