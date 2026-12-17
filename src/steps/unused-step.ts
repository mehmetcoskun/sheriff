import { rm } from 'node:fs/promises';
import { join } from 'node:path';
import { withoutFiles } from '#src/source/filtered-copy';
import { isIgnoredPath } from '#src/source/ignore-match';
import { BUN, MANIFEST_FILE } from '#src/source/known-names';
import { packageBin } from '#src/source/package-bin';
import { isRecord, parseJsonc, type JsonValue } from '#src/source/parse-jsonc';
import { userIgnoredFiles } from '#src/source/project-files';
import { readText } from '#src/source/read-text';
import { runCommand } from '#src/source/run-command';
import { scratchDir } from '#src/source/scratch-dir';
import type { App, Finding, Step } from '#src/types';
import { commonjsReads } from './commonjs-reads';
import { exposedEnums, isExposedMember } from './exposed-enums';
import { knipSetup } from './knip-config';
import { tail } from './tools/tool-output';

const KNIP_REPORTER = 'json';

type KnipEntry = { name?: string; namespace?: string; line?: number; col?: number };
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

function entryName(part: unknown): string {
  if (!isEntry(part)) return typeof part === 'string' ? part : JSON.stringify(part);
  if (part.name === undefined) return JSON.stringify(part);
  return part.namespace ? `${part.namespace}.${part.name}` : part.name;
}

// `duplicates` and `cycles` list a group of names per issue; the rest one name each, a namespace export as `ns.name`; an unknown shape shows as it came.
function entryFinding(file: string, kind: string, entry: unknown): Finding {
  const label = KNIP_KINDS[kind] ?? kind;
  if (kind === 'files') return { file, text: label };
  const group: unknown[] = Array.isArray(entry) ? entry : [entry];
  const [first] = group.filter(isEntry);
  const place = first?.line === undefined ? {} : { line: first.line, ...(first.col === undefined ? {} : { column: first.col }) };
  return { file, ...place, text: `${label}: ${group.map(entryName).join(', ')}` };
}

// Every kind the report carries is shown, an unknown one under knip's own name, so a newer knip never hides a finding.
function knipFindings(report: KnipReport): Finding[] {
  return (report.issues ?? []).flatMap((issue) => {
    const file = typeof issue['file'] === 'string' ? issue['file'] : '';
    return Object.entries(issue)
      .filter(([kind, entries]) => !ROW_KEYS.has(kind) && Array.isArray(entries))
      .flatMap(([kind, entries]) => (Array.isArray(entries) ? entries.map((entry) => entryFinding(file, kind, entry)) : []));
  });
}

const EXPORT_KINDS = [KNIP_KINDS['exports'], KNIP_KINDS['types']];
const LEADING_DOT = /^\.\//;

function isExportFinding(finding: Finding): boolean {
  return EXPORT_KINDS.some((label) => finding.text.startsWith(`${label}:`));
}

// Every file an `exports` field points at: a string, a subpath map, conditions (`import`, `require`, `types`) nested at any depth, or fallback lists.
function exportTargets(value: JsonValue | undefined): string[] {
  if (typeof value === 'string') return [value.replace(LEADING_DOT, '')];
  if (Array.isArray(value)) return value.flatMap(exportTargets);
  return isRecord(value) ? Object.values(value).flatMap(exportTargets) : [];
}

// A package's `exports` field is its public face: what those files export is used by the projects that install it, not inside it.
function publishedFiles(manifest: JsonValue): Set<string> {
  return new Set(exportTargets(isRecord(manifest) ? manifest['exports'] : undefined));
}

function publishedNotes(published: Set<string>, findings: Finding[]): Finding[] {
  const kept = [...published].filter((file) => findings.some((finding) => finding.file === file && isExportFinding(finding)));
  return kept.map((file) => ({ file: MANIFEST_FILE, text: `${file} package.json exports girişi; export'ları paketi kuranlarca kullanılır sayıldı` }));
}

async function runKnip(app: App, scratch: string): Promise<{ findings: Finding[]; notes: Finding[] }> {
  const manifest = parseJsonc(await readText(join(app.dir, MANIFEST_FILE)));
  const setup = await knipSetup(app.dir, manifest, scratch);
  const argv = [BUN, packageBin('knip', 'bin/knip-bun.js'), '--reporter', KNIP_REPORTER, '--no-progress', '--no-config-hints', ...setup.args];
  // Knip's own ignore options only hide results; a left-out file must not count as a user of what it imports.
  const { code, stdout, output } = await withoutFiles(app.dir, await userIgnoredFiles(app), (dir) => runCommand(argv, dir));
  const json = stdout.slice(stdout.indexOf('{'), stdout.lastIndexOf('}') + 1);
  if (code === KNIP_FAILED || !json) return { findings: [...setup.findings, ...tail(output, 'knip çalışmadı')], notes: setup.notes };
  const report: KnipReport = JSON.parse(json);
  // Generated code stays in the run, since the app imports it, but nothing in it is reported.
  const shown = knipFindings(report).filter((finding) => !isIgnoredPath(finding.file, app.ignore));
  const published = publishedFiles(manifest);
  const exposed = await exposedEnums(app);
  const kept = shown.filter((finding) => !(published.has(finding.file) && isExportFinding(finding)) && !isExposedMember(finding, exposed));
  const commonjs = await commonjsReads(app, kept);
  const findings = kept.filter((finding) => !commonjs.used.has(finding));
  return { findings: [...setup.findings, ...findings], notes: [...setup.notes, ...publishedNotes(published, shown), ...commonjs.notes] };
}

export const unusedStep: Step = {
  key: 'unused',
  isInstallNeeded: true,
  title: 'Kullanılmayan dosya, export ve paket yok',
  run: async (app) => {
    const scratch = await scratchDir('sheriff-knip-');
    try {
      return await runKnip(app, scratch);
    } finally {
      await rm(scratch, { recursive: true, force: true });
    }
  },
};
