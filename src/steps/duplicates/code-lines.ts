import { parseText } from '#src/source/parse-source';

export type CodeLine = { line: number; text: string };

// A line that only closes what an earlier one opened or holds punctuation alone says nothing about a copy: `});`, `</Tag>`, `return (`, `) : (`.
const CLOSING_PARTS = /<\/[\w.:-]*>|\breturn\b/g;
const WORD = /[\w$]/;
const SPACE = ' ';
// Masking leaves gaps of different widths; two lines are the same code whatever the spacing between their tokens.
const SPACES = /\s+/g;

type Range = { start: number; end: number };

// Comments and import or re-export statements are blanked character by character, so code sharing a line with them still counts.
function maskedText(text: string, ranges: Range[]): string {
  const characters = text.split('');
  for (const range of ranges) {
    for (let index = range.start; index < range.end; index += 1) {
      if (characters[index] !== '\n') characters[index] = SPACE;
    }
  }
  return characters.join('');
}

function scriptMask(path: string, text: string): string {
  const source = parseText(path, text);
  const imports = source.program.body.filter(
    (statement) =>
      statement.type === 'ImportDeclaration' ||
      ((statement.type === 'ExportNamedDeclaration' || statement.type === 'ExportAllDeclaration') && statement.source !== null),
  );
  return maskedText(text, [...source.comments, ...imports]);
}

// The lines of a file that carry code, trimmed, each with its line number: what a copy is made of.
export function codeLines(path: string, text: string): CodeLine[] {
  return scriptMask(path, text)
    .split('\n')
    .flatMap((raw, index) => {
      const trimmed = raw.trim().replace(SPACES, SPACE);
      return WORD.test(trimmed.replace(CLOSING_PARTS, '')) ? [{ line: index + 1, text: trimmed }] : [];
    });
}
