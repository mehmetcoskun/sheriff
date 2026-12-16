import { Diagonals, type CodeFile, type Place } from './diagonals';

export type { CodeFile } from './diagonals';
export type Copy = { at: Place; of: Place; length: number };

function windowKey(file: CodeFile, index: number, minLines: number): string {
  return file.lines
    .slice(index, index + minLines)
    .map((line) => line.shape)
    .join('\n');
}

// Places grouped by the lines they start: the common-prefix index every pair of a copy shares, with no cap on how many places one group holds.
function windowGroups(files: CodeFile[], minLines: number): Place[][] {
  const groups = new Map<string, Place[]>();
  for (const file of files) {
    for (let index = 0; index + minLines <= file.lines.length; index += 1) {
      const key = windowKey(file, index, minLines);
      const group = groups.get(key);
      if (group) group.push({ file, index });
      else groups.set(key, [{ file, index }]);
    }
  }
  return [...groups.values()].filter((group) => group.length > 1);
}

// Every maximal run two places share, the later place first; a pair whose lines before also match is the same run seen further in.
function pairCopies(group: Place[], minLines: number, diagonals: Diagonals): Copy[] {
  const copies: Copy[] = [];
  group.forEach((at, position) => {
    for (const of of group.slice(0, position)) {
      const diagonal = diagonals.for(at, of);
      const length = diagonal.runFrom(of.index);
      if (length >= minLines && !diagonal.isContinuation(of.index)) copies.push({ at, of, length });
    }
  });
  return copies;
}

// A file's lines as a copy compares them: shapes, and locals named by where each first appears, so a renamed copy reads alike.
function signature(file: CodeFile): string {
  const names = new Map<string, number>();
  return file.lines
    .map((line) => `${line.shape}\0${line.locals.map((name) => String(names.get(name) ?? names.set(name, names.size).size - 1)).join(',')}`)
    .join('\n');
}

// A file the same as an earlier one is one whole copy of it (Codex 11/9): its every other copy would only repeat lines both sides already hold, so it is left out of the pairing.
function wholeCopies(files: CodeFile[], minLines: number): { copies: Copy[]; rest: CodeFile[] } {
  const firsts = new Map<string, CodeFile>();
  const copies: Copy[] = [];
  const rest: CodeFile[] = [];
  for (const file of files) {
    const key = signature(file);
    const first = firsts.get(key);
    if (first === undefined) firsts.set(key, file);
    if (first === undefined || file.lines.length < minLines) rest.push(file);
    else copies.push({ at: { file, index: 0 }, of: { file: first, index: 0 }, length: file.lines.length });
  }
  return { copies, rest };
}

function byPlace(left: Place, right: Place): number {
  return left.file.path.localeCompare(right.file.path) || left.index - right.index;
}

function byLength(left: Copy, right: Copy): number {
  return right.length - left.length || byPlace(left.at, right.at) || byPlace(left.of, right.of);
}

// Which lines of each file a reported copy already holds, on either of its sides.
class Coverage {
  private readonly lines = new Map<CodeFile, Set<number>>();

  holds(place: Place, length: number): boolean {
    const held = this.lines.get(place.file);
    return held !== undefined && Array.from({ length }, (_, offset) => place.index + offset).every((index) => held.has(index));
  }

  add(place: Place, length: number): void {
    const held = this.lines.get(place.file) ?? new Set<number>();
    for (let offset = 0; offset < length; offset += 1) held.add(place.index + offset);
    this.lines.set(place.file, held);
  }
}

// Every run of at least minLines identical code lines, reported at its later place, whatever order the files come in; a copy is left out only when reported copies already hold both its sides.
export function findCopies(files: CodeFile[], minLines: number): Copy[] {
  const sorted = [...files].sort((left, right) => left.path.localeCompare(right.path));
  const { copies: whole, rest } = wholeCopies(sorted, minLines);
  const diagonals = new Diagonals();
  const candidates = [...whole, ...windowGroups(rest, minLines).flatMap((group) => pairCopies(group, minLines, diagonals))].sort(byLength);
  const coverage = new Coverage();
  const copies = candidates.filter((copy) => {
    if (coverage.holds(copy.at, copy.length) && coverage.holds(copy.of, copy.length)) return false;
    coverage.add(copy.at, copy.length);
    coverage.add(copy.of, copy.length);
    return true;
  });
  return copies.sort((left, right) => byPlace(left.at, right.at) || byPlace(left.of, right.of));
}
