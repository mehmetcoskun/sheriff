import type { CodeLine } from './code-lines';

export type CodeFile = { path: string; lines: CodeLine[] };
export type Place = { file: CodeFile; index: number };

// Local names paired between the two sides of a window; a name paired with two others, or two names with one, is a conflict.
class Renaming {
  private readonly pairs = new Map<string, number>();
  private readonly partners = new Map<string, number>();
  conflicts = 0;

  // How many different partners `side` has now that one more (or one fewer) pair names it.
  private partner(side: string, step: number): void {
    const before = this.partners.get(side) ?? 0;
    const after = before + step;
    this.partners.set(side, after);
    this.conflicts += Number(after > 1) - Number(before > 1);
  }

  private change(name: string, other: string, step: number): void {
    const key = `${name}\0${other}`;
    const before = this.pairs.get(key) ?? 0;
    const after = before + step;
    this.pairs.set(key, after);
    if (before > 0 === after > 0) return;
    // A pair that appears or disappears changes the partner count of both its names.
    this.partner(`<${name}`, step);
    this.partner(`>${other}`, step);
  }

  apply(left: string[], right: string[], step: number): void {
    left.forEach((name, position) => this.change(name, right[position] ?? '', step));
  }
}

// One diagonal: line `j` of the earlier side against line `j + offset` of the later. For every start it knows how far a copy runs (lines alike, one consistent renaming, and within one file ending before the later copy begins), found in one pass.
export class Diagonal {
  private readonly runs = new Map<number, number>();

  constructor(
    private readonly at: CodeFile,
    private readonly of: CodeFile,
    private readonly offset: number,
  ) {
    this.measure();
  }

  private isAlike(index: number): boolean {
    const shape = this.of.lines[index]?.shape;
    return shape !== undefined && shape === this.at.lines[index + this.offset]?.shape;
  }

  private sides(index: number): [string[], string[]] {
    return [this.at.lines[index + this.offset]?.locals ?? [], this.of.lines[index]?.locals ?? []];
  }

  // A window that renames consistently stays so when it shrinks, so its end only ever moves forward.
  private measure(): void {
    const first = Math.max(0, -this.offset);
    const last = Math.min(this.of.lines.length, this.at.lines.length - this.offset);
    const limit = this.at === this.of ? this.offset : Number.POSITIVE_INFINITY;
    const renaming = new Renaming();
    let end = first;
    for (let start = first; start < last; start += 1) {
      if (end < start) end = start;
      while (end < last && end - start < limit && this.isAlike(end)) {
        renaming.apply(...this.sides(end), 1);
        if (renaming.conflicts === 0) {
          end += 1;
          continue;
        }
        renaming.apply(...this.sides(end), -1);
        break;
      }
      this.runs.set(start, end - start);
      if (end > start) renaming.apply(...this.sides(start), -1);
    }
  }

  // How far the copy starting at this line of the earlier side runs.
  runFrom(index: number): number {
    return this.runs.get(index) ?? 0;
  }

  // A start whose line before is alike and runs on past this run's end is the same copy seen further in.
  isContinuation(index: number): boolean {
    return index > 0 && this.isAlike(index - 1) && this.runFrom(index - 1) > this.runFrom(index);
  }
}

// Diagonals made once and shared by every pair of places on them.
export class Diagonals {
  private readonly made = new Map<CodeFile, Map<CodeFile, Map<number, Diagonal>>>();

  for(at: Place, of: Place): Diagonal {
    const offset = at.index - of.index;
    const byLater = this.made.get(at.file) ?? new Map<CodeFile, Map<number, Diagonal>>();
    const byOffset = byLater.get(of.file) ?? new Map<number, Diagonal>();
    this.made.set(at.file, byLater);
    byLater.set(of.file, byOffset);
    const known = byOffset.get(offset);
    if (known) return known;
    const diagonal = new Diagonal(at.file, of.file, offset);
    byOffset.set(offset, diagonal);
    return diagonal;
  }
}
