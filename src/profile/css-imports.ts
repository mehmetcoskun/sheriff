const IMPORT = '@import';
const QUOTES = new Set(['"', "'"]);
const IMPORT_TARGET = /^\s*(?:url\(\s*)?(['"])((?:\\.|(?!\1).)*)\1/s;
const UNQUOTED_URL = /^\s*url\(\s*([^'")\s]+)\s*\)/;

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

function importTarget(statement: string): string | null {
  const quoted = IMPORT_TARGET.exec(statement);
  if (quoted) return quoted[2] ?? null;
  return UNQUOTED_URL.exec(statement)?.[1] ?? null;
}

function isImportAt(text: string, index: number): boolean {
  return text.startsWith(IMPORT, index) && !/[\w-]/.test(text[index + IMPORT.length] ?? '');
}

// Where the next token starts when `index` opens a comment or a string; null for any other character.
function skipped(text: string, index: number): number | null {
  if (text.startsWith('/*', index)) return afterComment({ text, index });
  return QUOTES.has(text[index] ?? '') ? afterString({ text, index }) : null;
}

// What each top-level `@import` statement of a stylesheet loads, read as CSS reads it: strings with their escapes, comments and blocks are skipped, so text inside them is never a statement.
export function topLevelImports(text: string): string[] {
  const targets: string[] = [];
  let depth = 0;
  let isStatementStart = true;
  for (let index = 0; index < text.length;) {
    const next = skipped(text, index);
    if (next !== null) {
      isStatementStart &&= text.startsWith('/*', index);
      index = next;
    } else if (depth === 0 && isStatementStart && isImportAt(text, index)) {
      const end = statementEnd(text, index + IMPORT.length);
      const target = importTarget(text.slice(index + IMPORT.length, end));
      if (target !== null) targets.push(target);
      index = end + 1;
    } else {
      const char = text[index] ?? '';
      depth = Math.max(0, depth + (char === '{' ? 1 : 0) - (char === '}' ? 1 : 0));
      isStatementStart = ';{}'.includes(char) || (isStatementStart && /\s/.test(char));
      index += 1;
    }
  }
  return targets;
}
