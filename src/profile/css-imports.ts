const IMPORT = '@import';
const QUOTES = new Set(['"', "'"]);
const QUOTED_TARGET = /^(['"])((?:\\.|(?!\1).)*)\1/s;

type Scan = { text: string; index: number };

// Past a string that starts at `index`, its backslash escapes included.
function afterString(scan: Scan): number {
  const quote = scan.text[scan.index];
  let index = scan.index + 1;
  while (index < scan.text.length && scan.text[index] !== quote) index += scan.text[index] === '\\' ? 2 : 1;
  return index + 1;
}

function afterComment(scan: Scan): number {
  const end = scan.text.indexOf('*/', scan.index + 2);
  return end === -1 ? scan.text.length : end + 2;
}

// The end of an @import statement: its `;` outside strings and comments, or the sheet's end.
function statementEnd(text: string, start: number): number {
  for (let index = start; index < text.length;) {
    const char = text[index] ?? '';
    if (QUOTES.has(char)) index = afterString({ text, index });
    else if (text.startsWith('/*', index)) index = afterComment({ text, index });
    else if (char === ';') return index;
    else index += 1;
  }
  return text.length;
}

// The quoted target after any whitespace and comments, as Tailwind reads it; `url(…)` is left to the browser and loads no Tailwind.
function importTarget(statement: string): string | null {
  let index = 0;
  while (index < statement.length) {
    if (/\s/.test(statement[index] ?? '')) index += 1;
    else if (statement.startsWith('/*', index)) index = afterComment({ text: statement, index });
    else break;
  }
  return QUOTED_TARGET.exec(statement.slice(index))?.[2] ?? null;
}

function isImportAt(text: string, index: number): boolean {
  return text.startsWith(IMPORT, index) && !/[\w-]/.test(text[index + IMPORT.length] ?? '');
}

// Where the next token starts when `index` opens a comment or a string; null for any other character.
function skipped(text: string, index: number): number | null {
  if (text.startsWith('/*', index)) return afterComment({ text, index });
  return QUOTES.has(text[index] ?? '') ? afterString({ text, index }) : null;
}

// What each `@import` statement of a stylesheet loads, read as CSS reads it: strings with their escapes and comments are skipped, so text inside them is never a statement; one in a block (`@media`) counts, as Tailwind loads it too.
export function stylesheetImports(text: string): string[] {
  const targets: string[] = [];
  let isStatementStart = true;
  for (let index = 0; index < text.length;) {
    const next = skipped(text, index);
    if (next !== null) {
      isStatementStart &&= text.startsWith('/*', index);
      index = next;
    } else if (isStatementStart && isImportAt(text, index)) {
      const end = statementEnd(text, index + IMPORT.length);
      const target = importTarget(text.slice(index + IMPORT.length, end));
      if (target !== null) targets.push(target);
      index = end + 1;
    } else {
      const char = text[index] ?? '';
      isStatementStart = ';{}'.includes(char) || (isStatementStart && /\s/.test(char));
      index += 1;
    }
  }
  return targets;
}
