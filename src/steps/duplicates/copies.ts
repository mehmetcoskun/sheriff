import type { CodeLine } from './code-lines';

export type CodeFile = { path: string; lines: CodeLine[] };
type Place = { file: CodeFile; index: number };
export type Copy = { at: Place; of: Place; length: number };

// One copy is reported against at most this many earlier places with the same lines; a block found in hundreds of files is still reported in each.
const MAX_PARTNERS = 64;

function textAt(place: Place, offset: number): string | undefined {
  return place.file.lines[place.index + offset]?.text;
}

// A pair already matching on the line before belongs to a copy reported there.
function isContinuation(at: Place, of: Place): boolean {
  if (at.index === 0 || of.index === 0) return false;
  return textAt(at, -1) === textAt(of, -1);
}

// How far the two places run on together; within one file the earlier copy must end before the later begins.
function runLength(at: Place, of: Place): number {
  const limit = at.file === of.file ? at.index - of.index : Number.POSITIVE_INFINITY;
  let length = 0;
  while (length < limit && textAt(at, length) !== undefined && textAt(at, length) === textAt(of, length)) length += 1;
  return length;
}

function longestCopy(at: Place, partners: Place[], minLines: number): Copy | undefined {
  let best: Copy | undefined;
  for (const of of partners) {
    if (isContinuation(at, of)) continue;
    const length = runLength(at, of);
    if (length >= minLines && (best === undefined || length > best.length)) best = { at, of, length };
  }
  return best;
}

function windowKey(file: CodeFile, index: number, minLines: number): string {
  return file.lines
    .slice(index, index + minLines)
    .map((line) => line.text)
    .join('\n');
}

// Every run of at least minLines identical code lines, each reported once at its later place against the earliest longest earlier one.
export function findCopies(files: CodeFile[], minLines: number): Copy[] {
  const seen = new Map<string, Place[]>();
  const copies: Copy[] = [];
  for (const file of files) {
    // Lines already inside a reported copy start no new one; a run of repeated lines would otherwise be found at every offset.
    let coveredUntil = 0;
    for (let index = 0; index + minLines <= file.lines.length; index += 1) {
      const key = windowKey(file, index, minLines);
      const at = { file, index };
      const partners = seen.get(key);
      const copy = index >= coveredUntil && partners ? longestCopy(at, partners, minLines) : undefined;
      if (copy) {
        copies.push(copy);
        coveredUntil = index + copy.length;
      }
      if (!partners) seen.set(key, [at]);
      else if (partners.length < MAX_PARTNERS) partners.push(at);
    }
  }
  return copies;
}
