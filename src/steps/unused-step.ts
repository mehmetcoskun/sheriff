import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, matchesGlob } from 'node:path';
import { withoutFiles } from '#src/source/filtered-copy';
import { packageBin } from '#src/source/package-bin';
import { isRecord, parseJsonc, type JsonValue } from '#src/source/parse-jsonc';
import { userIgnoredFiles } from '#src/source/project-files';
import { runCommand } from '#src/source/run-command';
import type { App, Finding, Step } from '#src/types';
import { knipSetup } from './knip-config';

type KnipEntry = { name?: string; namespace?: string; line?: number };
type KnipIssue = { [kind: string]: unknown };
type KnipReport = { issues?: KnipIssue[] };

// Knip exits 1 when it found something and 2 when it could not run.
const KNIP_FAILED = 2;
// Keys of an issue row that are not issue kinds.
const ROW_KEYS = new Set(['file', 'owners']);

const KNIP_KINDS: Record<string, string> = {
  files: 'hiçbir yerden kullanılmayan dosya',
  dependencies: 'kullanılmayan paket',
  devDependencies: 'kullanılmayan geliştirme paketi',
  optionalPeerDependencies: 'kullanılmayan isteğe bağlı eş paket',
  unlisted: 'package.json’da olmayan paket',
  binaries: 'package.json’da olmayan komut',
  unresolved: 'çözülemeyen import',
  exports: 'kullanılmayan export',
  types: 'kullanılmayan tip exportu',
  nsExports: 'namespace üzerinden açılıp kullanılmayan export',
  nsTypes: 'namespace üzerinden açılıp kullanılmayan tip',
  enumMembers: 'kullanılmayan enum üyesi',
  namespaceMembers: 'kullanılmayan namespace üyesi',
  duplicates: 'iki adla export edilmiş',
  cycles: 'döngüsel import',
  catalog: 'kullanılmayan katalog girdisi',
  catalogReferences: 'katalogda olmayan paket',
  subpaths: 'kullanılmayan paket alt yolu',
};

function isEntry(value: unknown): value is KnipEntry {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

// `duplicates` and `cycles` list a group of names per issue; the rest one name each, a namespace export as `ns.name`.
function entryFinding(file: string, kind: string, entry: unknown): Finding | null {
  const label = KNIP_KINDS[kind] ?? kind;
  if (kind === 'files') return { file, text: label };
  const group = Array.isArray(entry) ? entry.filter(isEntry) : [entry].filter(isEntry);
  const [first] = group;
  if (!first) return null;
  const names = group.map((part) => (part.namespace ? `${part.namespace}.${part.name ?? ''}` : (part.name ?? ''))).join(', ');
  return { file, line: first.line, text: `${label}: ${names}` };
}

// Every kind the report carries is shown, an unknown one under knip's own name, so a newer knip never hides a finding.
function knipFindings(report: KnipReport): Finding[] {
  return (report.issues ?? []).flatMap((issue) => {
    const file = typeof issue['file'] === 'string' ? issue['file'] : '';
    return Object.entries(issue)
      .filter(([kind, entries]) => !ROW_KEYS.has(kind) && Array.isArray(entries))
      .flatMap(([kind, entries]) => (Array.isArray(entries) ? entries.flatMap((entry) => entryFinding(file, kind, entry) ?? []) : []));
  });
}

const EXPORT_KINDS = [KNIP_KINDS['exports'], KNIP_KINDS['types']];
const LEADING_DOT = /^\.\//;

function isExportFinding(finding: Finding): boolean {
  return EXPORT_KINDS.some((label) => finding.text.startsWith(`${label}:`));
}

// A package's `exports` map is its public face: what those files export is used by the projects that install it, not inside it.
function publishedFiles(manifest: JsonValue): Set<string> {
  const exportsMap = isRecord(manifest) ? manifest['exports'] : undefined;
  const targets = isRecord(exportsMap) ? Object.values(exportsMap) : [];
  return new Set(targets.flatMap((target) => (typeof target === 'string' ? [target.replace(LEADING_DOT, '')] : [])));
}

async function runKnip(app: App, scratch: string): Promise<{ findings: Finding[]; notes: Finding[] }> {
  const manifest = parseJsonc(await readFile(join(app.dir, 'package.json'), 'utf8'));
  const setup = await knipSetup(app.dir, manifest, scratch);
  const argv = ['bun', packageBin('knip', 'bin/knip-bun.js'), '--reporter', 'json', '--no-progress', '--no-config-hints', ...setup.args];
  // Knip's own ignore options only hide results; a left-out file must not count as a user of what it imports.
  const { code, stdout, output } = await withoutFiles(app.dir, await userIgnoredFiles(app), (dir) => runCommand(argv, dir));
  const json = stdout.slice(stdout.indexOf('{'), stdout.lastIndexOf('}') + 1);
  if (code === KNIP_FAILED || !json) return { findings: [{ file: '', text: `knip çalışmadı: ${output.trim()}` }], notes: setup.notes };
  const report: KnipReport = JSON.parse(json);
  // Generated code stays in the run, since the app imports it, but nothing in it is reported.
  const published = publishedFiles(manifest);
  const findings = knipFindings(report).filter(
    (finding) => !app.ignore.some((pattern) => matchesGlob(finding.file, pattern)) && !(published.has(finding.file) && isExportFinding(finding)),
  );
  return { findings, notes: setup.notes };
}

export const unusedStep: Step = {
  key: 'unused',
  isInstallNeeded: true,
  title: 'Kullanılmayan dosya, export ve paket yok',
  run: async (app) => {
    const scratch = await mkdtemp(join(tmpdir(), 'sheriff-knip-'));
    try {
      return await runKnip(app, scratch);
    } finally {
      await rm(scratch, { recursive: true, force: true });
    }
  },
};
