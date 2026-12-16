import { dirname, join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { configStep } from '#src/steps/config/config-step';
import type { App, StepOutcome } from '#src/types';
import { linkSheriff, linkTools, makeApp, makeProject } from './fixture';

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
      'çekirdek kural gevşetilemez: eslint/max-params (src/**/*.service.ts)',
      'çekirdek kural gevşetilemez: eslint/max-lines (src/**/*.service.ts)',
    ]);
  });

  it('accepts a core rule repeated with the profile value, and fails a missing config', async () => {
    const config = { extends: [PROFILE], rules: { 'typescript/no-explicit-any': 'error' } };
    expect((await run(await sheriffApp({ '.oxlintrc.json': JSON.stringify(config) }))).texts).toEqual([]);
    const app = await sheriffApp({ '.oxlintrc.json': '' });
    expect((await run(app)).texts).toEqual(['.oxlintrc.json yok ya da okunamıyor']);
  });
});

describe('configStep prettier', () => {
  it('accepts the tailwind setting with a stylesheet', async () => {
    const prettier = "import sheriff from 'sheriff/prettier-tailwind';\n\nexport default { ...sheriff, tailwindStylesheet: './src/index.css' };\n";
    expect((await run(await sheriffApp({ '.prettierrc.mjs': prettier }))).texts).toEqual([]);
  });

  it('fails other keys and other config files', async () => {
    const prettier = "import sheriff from 'sheriff/prettier';\n\nexport default { ...sheriff, printWidth: 80 };\n";
    const app = await sheriffApp({ '.prettierrc.mjs': prettier, 'prettier.config.js': 'export default {};\n' });
    expect((await run(app)).texts).toEqual(['izin verilmeyen prettier ayarı: printWidth', 'başka prettier ayarı olmamalı: prettier.config.js']);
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

  it('accepts the two options set without strict', async () => {
    const tsconfig = JSON.stringify({ compilerOptions: { strict: false, noImplicitAny: true, strictNullChecks: true }, include: ['src'] });
    expect((await run(await sheriffApp({ 'tsconfig.json': tsconfig }))).texts).toEqual([]);
  });
});
