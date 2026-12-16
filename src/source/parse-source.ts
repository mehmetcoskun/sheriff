import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { parseSync, type Comment, type EcmaScriptModule, type Program } from 'oxc-parser';

export type ParsedSource = {
  path: string;
  text: string;
  program: Program;
  comments: Comment[];
  module: EcmaScriptModule;
  lineOf: (offset: number) => number;
  at: (offset: number) => Position;
  // Syntax errors the parser recovered from, each where the parser points; a file with any is not what its author meant.
  errors: ParseError[];
};

type ParseError = { message: string; offset: number };

export type Position = { line: number; column: number };

function lineStarts(text: string): number[] {
  const starts = [0];
  for (let index = text.indexOf('\n'); index !== -1; index = text.indexOf('\n', index + 1)) starts.push(index + 1);
  return starts;
}

function lineLookup(text: string): (offset: number) => number {
  const starts = lineStarts(text);
  return (offset) => {
    let low = 0;
    let high = starts.length - 1;
    while (low < high) {
      const middle = Math.ceil((low + high) / 2);
      if ((starts[middle] ?? 0) <= offset) low = middle;
      else high = middle - 1;
    }
    return low + 1;
  };
}

// Columns count from 1 in UTF-16 units, as editors and tsc report them, so two findings on one line stay apart.
function positionLookup(text: string, lineOf: (offset: number) => number): (offset: number) => Position {
  const starts = lineStarts(text);
  return (offset) => {
    const line = lineOf(offset);
    return { line, column: offset - (starts[line - 1] ?? 0) + 1 };
  };
}

export function parseText(path: string, text: string): ParsedSource {
  const result = parseSync(path, text);
  const lineOf = lineLookup(text);
  const errors = result.errors.map((error) => ({ message: error.message, offset: error.labels[0]?.start ?? 0 }));
  return { path, text, program: result.program, comments: result.comments, module: result.module, lineOf, at: positionLookup(text, lineOf), errors };
}

export async function parseSource(dir: string, path: string): Promise<ParsedSource> {
  return parseText(path, await readFile(join(dir, path), 'utf8'));
}
