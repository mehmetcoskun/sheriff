import { existsSync } from 'node:fs';
import { readFile } from 'node:fs/promises';
import { join, matchesGlob } from 'node:path';
import { packageBin } from '#src/source/package-bin';
import { isRecord, parseJsonc, type JsonValue } from '#src/source/parse-jsonc';
import { runCommand } from '#src/source/run-command';
import type { App, Finding, Step } from '#src/types';

type KnipEntry = { name: string; line?: number };
type KnipIssue = { file: string; [kind: string]: KnipEntry[] | string };
type KnipReport = { issues?: KnipIssue[] };

const KNIP_CONFIGS = ['knip.json', 'knip.jsonc', '.knip.json', '.knip.jsonc', 'knip.ts', 'knip.config.ts', 'knip.js', 'knip.config.js'];
// Apps without their own knip config get this one, which skips generated code.
const DEFAULT_CONFIG = join(import.meta.dirname, '..', '..', 'knip.default.json');

const KNIP_KINDS: Record<string, string> = {
  files: 'hiçbir yerden kullanılmayan dosya',
  dependencies: 'kullanılmayan paket',
  devDependencies: 'kullanılmayan geliştirme paketi',
  unlisted: 'package.json’da olmayan paket',
  exports: 'kullanılmayan export',
  types: 'kullanılmayan tip exportu',
  enumMembers: 'kullanılmayan enum üyesi',
  duplicates: 'iki adla export edilmiş',
  unresolved: 'çözülemeyen import',
  binaries: 'package.json’da olmayan komut',
};

function isEntryList(value: KnipEntry[] | string | undefined): value is KnipEntry[] {
  return Array.isArray(value);
}

function entryFinding(file: string, kind: string, label: string, entry: KnipEntry): Finding {
  return kind === 'files' ? { file, text: label } : { file, line: entry.line, text: `${label}: ${entry.name}` };
}

function knipFindings(report: KnipReport): Finding[] {
  return (report.issues ?? []).flatMap((issue) =>
    Object.entries(KNIP_KINDS).flatMap(([kind, label]) => {
      const entries = issue[kind];
      return isEntryList(entries) ? entries.map((entry) => entryFinding(issue.file, kind, label, entry)) : [];
    }),
  );
}

function configArgs(app: App, manifest: JsonValue): string[] {
  const hasOwnConfig = KNIP_CONFIGS.some((name) => existsSync(join(app.dir, name))) || (isRecord(manifest) && manifest['knip'] !== undefined);
  return hasOwnConfig ? [] : ['--config', DEFAULT_CONFIG];
}

export const unusedStep: Step = {
  key: 'unused',
  isInstallNeeded: true,
  title: 'Kullanılmayan dosya, export ve paket yok',
  run: async (app) => {
    const manifest = parseJsonc(await readFile(join(app.dir, 'package.json'), 'utf8'));
    const argv = ['bun', packageBin('knip', 'bin/knip-bun.js'), '--reporter', 'json', '--no-progress', '--no-config-hints', ...configArgs(app, manifest)];
    const { stdout, output } = await runCommand(argv, app.dir);
    const json = stdout.slice(stdout.indexOf('{'), stdout.lastIndexOf('}') + 1);
    if (!json) return [{ file: '', text: output.trim() }];
    const report: KnipReport = JSON.parse(json);
    // Knip reads the whole app to follow imports; sheriff.json's ignores only hide what it reports.
    return knipFindings(report).filter((finding) => !app.ignore.some((pattern) => matchesGlob(finding.file, pattern)));
  },
};
