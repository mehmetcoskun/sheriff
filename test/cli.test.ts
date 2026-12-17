import { readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { runCommand } from '#src/source/run-command';
import { CLI, linkSheriff, linkTools, makeApp, makeProject, writeProfile } from './fixture';

describe('sheriff CLI', () => {
  it('prints one JSON report, streams KARNE_STEP progress and exits 1 on a failure', async () => {
    const root = await makeProject({ 'web/package.json': JSON.stringify({ name: 'web' }), 'web/src/BadName.ts': 'export const total = 1;\n' });
    const { code, stdout, output } = await runCommand(['bun', CLI, '--json', 'web'], root);
    const report = JSON.parse(stdout);
    expect(code).toBe(1);
    expect(report.projects).toEqual(['web', 'repo']);
    expect(report.steps.structure).toBe(
      'Dosya/klasör adları, dosya başına bileşen, hook, import, yorum, parametre, sayı, ad düzeni, boş test, migration, tekrar eden sorgu ve sabit, yerel derleme klasörü',
    );
    expect(report.results.web.structure).toMatchObject({ status: 'fail', count: 1, items: [{ file: 'src/BadName.ts' }] });
    expect(report.results.web.i18n.status).toBe('na');
    expect(output).toContain('KARNE_STEP {"projects":["web","repo"]}');
    expect(output).toContain('"statuses":{"i18n":{"status":"na","count":0,"reason":"locales klasörü yok"}}');
  });

  it('reports a loosened app setting as a config failure and a sheriff.json exception as a note', async () => {
    const exception = { app: 'web', rule: 'eslint/no-console', files: ['src/a.ts'], reason: 'CLI çıktısı konsola yazılır' };
    const root = await makeProject({
      'web/package.json': JSON.stringify({ name: 'web' }),
      'web/src/a.ts': 'export const a = 1;\n',
      'sheriff.json': JSON.stringify({ lintExceptions: [exception] }),
    });
    await linkTools(root);
    await linkSheriff(root);
    const app = makeApp(join(root, 'web'), { hasReact: false, lintExceptions: [exception] });
    await writeProfile(app);
    const path = join(root, 'web', '.oxlintrc.json');
    const oxlint = JSON.parse(await readFile(path, 'utf8'));
    await writeFile(path, JSON.stringify({ ...oxlint, rules: { ...oxlint.rules, 'eslint/complexity': 'off' } }));
    const { stdout } = await runCommand(['bun', CLI, '--json', 'web'], root);
    const config = JSON.parse(stdout).results.web.config;
    expect(config.status).toBe('fail');
    expect(config.items).toContainEqual({ file: '.oxlintrc.json', text: 'gevşetilmiş kural: eslint/complexity' });
    expect(config.notes).toEqual([{ file: 'sheriff.json', text: 'istisna: eslint/no-console (src/a.ts): CLI çıktısı konsola yazılır' }]);
  });

  it('exits 2 with usage for an unknown flag or app name, without running checks', async () => {
    const root = await makeProject({ 'web/package.json': JSON.stringify({ name: 'web' }) });
    const flag = await runCommand(['bun', CLI, '--jsn'], root);
    expect(flag).toMatchObject({ code: 2, stdout: '' });
    expect(flag.output).toContain('bilinmeyen seçenek: --jsn');
    const app = await runCommand(['bun', CLI, 'admin'], root);
    expect(app).toMatchObject({ code: 2, stdout: '' });
    expect(app.output).toContain('uygulama bulunamadı: admin (var olanlar: web)');
  });

  it('fails the repo discovery step when a listed app is missing', async () => {
    const root = await makeProject({ 'web/package.json': JSON.stringify({ name: 'web' }), 'sheriff.json': JSON.stringify({ apps: ['web', 'admin'] }) });
    const { code, stdout } = await runCommand(['bun', CLI, '--json'], root);
    expect(code).toBe(1);
    expect(JSON.parse(stdout).results.repo.discovery).toMatchObject({ status: 'fail', items: [{ file: 'sheriff.json' }] });
  });

  it('runs types, lint, format and tests itself, with no scripts in the app', async () => {
    const tsconfig = { compilerOptions: { strict: true, module: 'Preserve', moduleResolution: 'bundler', types: [] }, include: ['src'] };
    const root = await makeProject({
      'web/package.json': JSON.stringify({ name: 'web', devDependencies: { vitest: '5' } }),
      'web/tsconfig.json': `${JSON.stringify(tsconfig, null, 2)}\n`,
      'web/src/total.ts': 'export const total: number = "one";\n',
      'web/src/run.ts': 'async function load(): Promise<void> {}\nload();\nexport const done = true;\n',
      'web/src/sum.test.ts': "import { expect, it } from 'vitest';\n\nit('adds', () => {\n  expect(1 + 1).toBe(3);\n});\n",
    });
    await linkTools(root);
    await linkSheriff(root);
    await writeProfile(makeApp(join(root, 'web'), { hasReact: false }));
    const results = JSON.parse((await runCommand(['bun', CLI, '--json', 'web'], root)).stdout).results.web;
    expect(results.types.items).toEqual([{ file: 'src/total.ts', line: 1, column: 14, text: "TS2322: Type 'string' is not assignable to type 'number'." }]);
    expect(results.lint.items).toContainEqual(expect.objectContaining({ file: 'src/run.ts', line: 2, text: expect.stringContaining('no-floating-promises') }));
    expect(results.format.items).toContainEqual({ file: 'src/total.ts', text: 'prettier biçiminde değil' });
    expect(results.format.items).not.toContainEqual(expect.objectContaining({ file: 'src/sum.test.ts' }));
    expect(results.tests).toMatchObject({ status: 'fail', items: [{ file: 'src/sum.test.ts' }] });
  });

  it('prints only failing steps with --quiet', async () => {
    const root = await makeProject({ 'web/package.json': JSON.stringify({ name: 'web' }), 'web/src/BadName.ts': 'export const total = 1;\n' });
    const { stdout } = await runCommand(['bun', CLI, '--quiet'], root);
    expect(stdout).toContain('✗ structure (1)');
    expect(stdout).not.toContain('✓');
  });
});
