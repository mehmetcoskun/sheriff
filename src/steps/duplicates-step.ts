import { mkdtemp, readFile, realpath, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { runJscpd } from 'jscpd';
import { parseText } from '#src/source/parse-source';
import { projectFiles } from '#src/source/project-files';
import type { App, Finding, Step } from '#src/types';

// Six lines is where a copy stops being a coincidence and starts being a missing shared piece.
const MIN_CLONE_LINES = 6;
const MIN_CLONE_TOKENS = '50';

type CloneSide = { name: string; start: number; end: number };
type Clone = { lines: number; firstFile: CloneSide; secondFile: CloneSide };
type CloneReport = { duplicates: Clone[] };

// jscpd reports real paths, so a symlinked folder such as macOS /var must be compared through its real path.
function relativeTo(base: string, path: string): string {
  return path.startsWith(`${base}/`) ? path.slice(base.length + 1) : path;
}

// Import lists naturally repeat between neighbours; a clone counts only if the code below them is long enough on its own.
async function isImportOnly(side: CloneSide): Promise<boolean> {
  const source = parseText(side.name, await readFile(side.name, 'utf8'));
  const imports = source.program.body.filter(
    (statement) =>
      statement.type === 'ImportDeclaration' || statement.type === 'ExportAllDeclaration' || (statement.type === 'ExportNamedDeclaration' && statement.source),
  );
  const lastImportLine = Math.max(0, ...imports.map((statement) => source.lineOf(statement.end)));
  const codeLines = side.end - Math.max(side.start - 1, lastImportLine);
  return codeLines < MIN_CLONE_LINES;
}

async function runClones(app: App): Promise<Clone[]> {
  // The shared inventory, file by file, so jscpd sees exactly what every other step checks.
  const prefixes = app.sourceDirs.map((dir) => `${dir}/`);
  const paths = (await projectFiles(app)).filter((path) => prefixes.some((prefix) => path.startsWith(prefix))).map((path) => join(app.dir, path));
  if (paths.length === 0) return [];
  const output = await mkdtemp(join(tmpdir(), 'sheriff-jscpd-'));
  const args = ['--min-lines', String(MIN_CLONE_LINES), '--min-tokens', MIN_CLONE_TOKENS, '--reporters', 'json'];
  runJscpd([...args, '--output', output, '--silent', '--absolute', ...paths], { encoding: 'utf8', cwd: app.dir });
  const report: CloneReport = JSON.parse(await readFile(join(output, 'jscpd-report.json'), 'utf8'));
  await rm(output, { recursive: true, force: true });
  return report.duplicates;
}

export const duplicatesStep: Step = {
  key: 'duplicates',
  title: 'Tekrar eden kod yok (6 satır ve üstü)',
  run: async (app) => {
    if (app.sourceDirs.length === 0) return { reason: 'kaynak klasörü yok' };
    const clones = await runClones(app);
    const base = await realpath(app.dir);
    const importOnly = await Promise.all(clones.map((clone) => isImportOnly(clone.firstFile)));
    return clones
      .filter((_clone, index) => !importOnly[index])
      .map((clone): Finding => ({
        file: relativeTo(base, clone.firstFile.name),
        line: clone.firstFile.start,
        text: `${clone.lines} satır ${relativeTo(base, clone.secondFile.name)}:${clone.secondFile.start} ile aynı`,
      }));
  },
};
