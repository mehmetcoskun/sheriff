import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { runCommand } from '#src/source/run-command';
import { linkSheriff, linkTools, makeProject } from './fixture';

const CLI = join(import.meta.dirname, '..', 'src', 'cli.ts');

describe('sheriff CLI', () => {
  it('prints one JSON report, streams KARNE_STEP progress and exits 1 on a failure', async () => {
    const root = await makeProject({ 'web/package.json': JSON.stringify({ name: 'web' }), 'web/src/BadName.ts': 'export const a = 1;\n' });
    const { code, stdout, output } = await runCommand(['bun', CLI, '--json', 'web'], root);
    const report = JSON.parse(stdout);
    expect(code).toBe(1);
    expect(report.projects).toEqual(['web', 'repo']);
    expect(report.steps.structure).toBe('Dosya/klasör adları, dosya başına bileşen, hook, import ve yorum düzeni');
    expect(report.results.web.structure).toMatchObject({ status: 'fail', count: 1, items: [{ file: 'src/BadName.ts' }] });
    expect(report.results.web.i18n.status).toBe('na');
    expect(output).toContain('KARNE_STEP {"projects":["web","repo"]}');
  });

  it('reports a loosened app setting as a config failure and its own exceptions as notes', async () => {
    const oxlint = { extends: ['../node_modules/sheriff/oxlint.node.json'], rules: { 'unicorn/no-null': 'off', 'eslint/complexity': 'off' } };
    const root = await makeProject({
      'web/package.json': JSON.stringify({ name: 'web' }),
      'web/.oxlintrc.json': JSON.stringify(oxlint),
      'web/src/a.ts': 'export const a = 1;\n',
    });
    await linkTools(root);
    await linkSheriff(root);
    const { stdout } = await runCommand(['bun', CLI, '--json', 'web'], root);
    const config = JSON.parse(stdout).results.web.config;
    expect(config.status).toBe('fail');
    expect(config.items).toContainEqual({ file: '.oxlintrc.json', text: 'çekirdek kural gevşetilemez: eslint/complexity (tüm dosyalar)' });
    expect(config.notes).toEqual([{ file: '.oxlintrc.json', text: 'istisna: unicorn/no-null = "off" (tüm dosyalar)' }]);
  });

  it('prints only failing steps with --quiet', async () => {
    const root = await makeProject({ 'web/package.json': JSON.stringify({ name: 'web' }), 'web/src/BadName.ts': 'export const a = 1;\n' });
    const { stdout } = await runCommand(['bun', CLI, '--quiet'], root);
    expect(stdout).toContain('✗ structure (1)');
    expect(stdout).not.toContain('✓');
  });
});
