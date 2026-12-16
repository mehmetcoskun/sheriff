import type { CodeLine } from './code-lines';

export type CodeFile = { path: string; lines: CodeLine[] };
type Place = { file: CodeFile; index: number };
export type Copy = { at: Place; of: Place; length: number };

function shapeAt(place: Place, offset: number): string | undefined {
  return place.file.lines[place.index + offset]?.shape;
}

// Local names may differ between the two places only by one consistent renaming: `prev` for `previous` all along, never two names for one.
function isConsistent(pairs: Map<string, string>, back: Map<string, string>, left: string[], right: string[]): boolean {
  return left.every((name, position) => {
    const other = right[position] ?? '';
    const isFree = !pairs.has(name) && !back.has(other);
    if (isFree) {
      pairs.set(name, other);
      back.set(other, name);
    }
    return pairs.get(name) === other && back.get(other) === name;
  });
}

// A pair belongs to the copy starting a line earlier only when that copy runs on through it; a renaming the line before breaks (`go(a)` beside `go(c)`, then `a` for `b`) leaves this start a copy of its own.
function isContinuation(at: Place, of: Place, length: number): boolean {
  if (at.index === 0 || of.index === 0 || shapeAt(at, -1) !== shapeAt(of, -1)) return false;
  return runLength({ file: at.file, index: at.index - 1 }, { file: of.file, index: of.index - 1 }) > length;
}

// How far the two places run on together; within one file the earlier copy must end before the later begins.
function runLength(at: Place, of: Place): number {
  const limit = at.file === of.file ? at.index - of.index : Number.POSITIVE_INFINITY;
  const pairs = new Map<string, string>();
  const back = new Map<string, string>();
  let length = 0;
  while (length < limit && shapeAt(at, length) !== undefined && shapeAt(at, length) === shapeAt(of, length)) {
    const left = at.file.lines[at.index + length]?.locals ?? [];
    const right = of.file.lines[of.index + length]?.locals ?? [];
    if (!isConsistent(pairs, back, left, right)) break;
    length += 1;
  }
  return length;
}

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
function pairCopies(group: Place[], minLines: number): Copy[] {
  const copies: Copy[] = [];
  group.forEach((at, position) => {
    for (const of of group.slice(0, position)) {
      const length = runLength(at, of);
      if (length >= minLines && !isContinuation(at, of, length)) copies.push({ at, of, length });
    }
  });
  return copies;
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
  const candidates = windowGroups(sorted, minLines)
    .flatMap((group) => pairCopies(group, minLines))
    .sort(byLength);
  const coverage = new Coverage();
  const copies = candidates.filter((copy) => {
    if (coverage.holds(copy.at, copy.length) && coverage.holds(copy.of, copy.length)) return false;
    coverage.add(copy.at, copy.length);
    coverage.add(copy.of, copy.length);
    return true;
  });
  return copies.sort((left, right) => byPlace(left.at, right.at) || byPlace(left.of, right.of));
}
