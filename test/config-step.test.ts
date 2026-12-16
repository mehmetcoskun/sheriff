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
