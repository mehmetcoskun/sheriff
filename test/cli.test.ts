import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { runCommand } from '#src/source/run-command';
import { makeProject } from './fixture';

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

  it('prints only failing steps with --quiet', async () => {
    const root = await makeProject({ 'web/package.json': JSON.stringify({ name: 'web' }), 'web/src/BadName.ts': 'export const a = 1;\n' });
    const { stdout } = await runCommand(['bun', CLI, '--quiet'], root);
    expect(stdout).toContain('✗ structure (1)');
    expect(stdout).not.toContain('✓');
  });
});
