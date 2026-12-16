import { mkdtemp, readFile, realpath, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { runJscpd } from 'jscpd';
import { parseText } from '#src/source/parse-source';
import { projectFiles } from '#src/source/project-files';
import type { App, Finding, Step } from '#src/types';

// Six meaningful lines is where a copy stops being a coincidence and starts being a missing shared piece; sheriff counts them itself.
const MIN_CLONE_LINES = 6;
// jscpd only finds candidates: a line less and few tokens, so a short-lined six-line copy is not lost to its own thresholds.
const CANDIDATE_LINES = '5';
const CANDIDATE_TOKENS = '20';
// A blank line or one holding only a comment says nothing about the copy.
const EMPTY_LINE = /^\s*(\/\/.*|\/\*.*|\*.*)?$/;
// Nor does one that only closes what an earlier line opened or holds punctuation alone: `});`, `</Primitive.Root>`, `return (`, `) : (`, `= {`.
const CLOSING_PARTS = /<\/[\w.:-]*>|\breturn\b/g;
const WORD = /[\w$]/;
// Only code is compared; translation files and styles repeat by nature and are not counted this way.
const CODE_FILE = /\.[cm]?[jt]sx?$/;

type Location = { line: number; column: number };
type CloneSide = { name: string; start: number; end: number; startLoc: Location; endLoc: Location };
type Clone = { lines: number; firstFile: CloneSide; secondFile: CloneSide };
type CloneReport = { duplicates: Clone[] };

// jscpd reports real paths, so a symlinked folder such as macOS /var must be compared through its real path.
function relativeTo(base: string, path: string): string {
  return path.startsWith(`${base}/`) ? path.slice(base.length + 1) : path;
}

// The lines of one side that carry code: not blank, not only a comment, not part of an import or re-export list.
async function codeLines(side: CloneSide): Promise<boolean[]> {
  const source = parseText(side.name, await readFile(side.name, 'utf8'));
  const importLines = new Set(
    source.program.body
      .filter(
        (statement) =>
          statement.type === 'ImportDeclaration' ||
          ((statement.type === 'ExportNamedDeclaration' || statement.type === 'ExportAllDeclaration') && statement.source),
      )
      .flatMap((statement) =>
        Array.from({ length: source.lineOf(statement.end) - source.lineOf(statement.start) + 1 }, (_unused, offset) => source.lineOf(statement.start) + offset),
      ),
  );
  const lines = source.text.split('\n');
  return Array.from({ length: side.end - side.start + 1 }, (_unused, offset) => {
    const line = side.start + offset;
    const text = coveredText(side, line, lines[line - 1] ?? '');
    return !importLines.has(line) && !EMPTY_LINE.test(text) && WORD.test(text.replace(CLOSING_PARTS, ''));
  });
}

// jscpd copies tokens, so a copy may start or end inside a line; there only the part inside the copy is read.
function coveredText(side: CloneSide, line: number, text: string): string {
  const end = line === side.endLoc.line ? side.endLoc.column : text.length;
  const start = line === side.startLoc.line ? side.startLoc.column : 0;
  return text.slice(start, end);
}

// A copy must carry six code lines on each side: blank lines fall in different places in the two copies, so each side is counted on its own and the shorter decides.
async function meaningfulLines(clone: Clone): Promise<number> {
  const [first, second] = await Promise.all([codeLines(clone.firstFile), codeLines(clone.secondFile)]);
  return Math.min(first.filter(Boolean).length, second.filter(Boolean).length);
}

function isContinued(previous: Clone, next: Clone): boolean {
  const isSamePair = previous.firstFile.name === next.firstFile.name && previous.secondFile.name === next.secondFile.name;
  const isFirstNear = next.firstFile.start >= previous.firstFile.start && next.firstFile.start <= previous.firstFile.end;
  const isSecondNear = next.secondFile.start >= previous.secondFile.start && next.secondFile.start <= previous.secondFile.end;
  return isSamePair && isFirstNear && isSecondNear;
}

function joinedSide(previous: CloneSide, next: CloneSide): CloneSide {
  return next.end > previous.end ? { ...previous, end: next.end, endLoc: next.endLoc } : previous;
}

// With a low token threshold jscpd reports a long copy as several pieces that share a line on both sides; those are one copy.
function joinedClones(clones: Clone[]): Clone[] {
  const sorted = clones.toSorted(
    (left, right) =>
      left.firstFile.name.localeCompare(right.firstFile.name) ||
      left.secondFile.name.localeCompare(right.secondFile.name) ||
      left.firstFile.start - right.firstFile.start,
  );
  const joined: Clone[] = [];
  for (const clone of sorted) {
    const previous = joined.at(-1);
    if (previous && isContinued(previous, clone)) {
      joined[joined.length - 1] = {
        lines: 0,
        firstFile: joinedSide(previous.firstFile, clone.firstFile),
        secondFile: joinedSide(previous.secondFile, clone.secondFile),
      };
    } else joined.push(clone);
  }
  return joined;
}

async function runClones(app: App): Promise<Clone[]> {
  // The shared inventory, file by file, so jscpd sees exactly what every other step checks.
  const prefixes = app.sourceDirs.map((dir) => `${dir}/`);
  const paths = (await projectFiles(app))
    .filter((path) => CODE_FILE.test(path) && prefixes.some((prefix) => path.startsWith(prefix)))
    .map((path) => join(app.dir, path));
  if (paths.length === 0) return [];
  const output = await mkdtemp(join(tmpdir(), 'sheriff-jscpd-'));
  const args = ['--min-lines', CANDIDATE_LINES, '--min-tokens', CANDIDATE_TOKENS, '--reporters', 'json'];
  runJscpd([...args, '--output', output, '--silent', '--absolute', ...paths], { encoding: 'utf8', cwd: app.dir });
  const report: CloneReport = JSON.parse(await readFile(join(output, 'jscpd-report.json'), 'utf8'));
  await rm(output, { recursive: true, force: true });
  return joinedClones(report.duplicates);
}

export const duplicatesStep: Step = {
  key: 'duplicates',
  title: 'Tekrar eden kod yok (6 satır ve üstü)',
  run: async (app) => {
    if (app.sourceDirs.length === 0) return { reason: 'kaynak klasörü yok' };
    const clones = await runClones(app);
    const base = await realpath(app.dir);
    const counts = await Promise.all(clones.map(meaningfulLines));
    return clones.flatMap((clone, index): Finding[] => {
      const count = counts[index] ?? 0;
      if (count < MIN_CLONE_LINES) return [];
      const other = `${relativeTo(base, clone.secondFile.name)}:${clone.secondFile.start}`;
      return [{ file: relativeTo(base, clone.firstFile.name), line: clone.firstFile.start, text: `${count} satır ${other} ile aynı` }];
    });
  },
};
