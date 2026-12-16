import { BLANK } from '#src/source/shell-script';

// A package script as POSIX sh reads it: words split on blanks outside quotes, `'…'` taken as written, `"…"` and `\x` escapes undone, and commands ended by `;`, `&`, `|`, `&&`, `||` or a new line outside quotes.
const SEPARATORS = new Set([';', '&', '|', '\n']);
const SINGLE = "'";
const DOUBLE = '"';
const ESCAPE = '\\';
// Inside double quotes a backslash escapes only these.
const DOUBLE_ESCAPES = new Set(['$', '`', DOUBLE, ESCAPE, '\n']);

type Reader = { text: string; at: number; commands: string[][]; words: string[]; word: string | null };

function endWord(reader: Reader): void {
  if (reader.word !== null) reader.words.push(reader.word);
  reader.word = null;
}

function endCommand(reader: Reader): void {
  endWord(reader);
  if (reader.words.length > 0) reader.commands.push(reader.words);
  reader.words = [];
}

function append(reader: Reader, text: string): void {
  reader.word = (reader.word ?? '') + text;
}

// `'…'` up to the next single quote, nothing escaped.
function readSingle(reader: Reader): void {
  const close = reader.text.indexOf(SINGLE, reader.at + 1);
  const end = close === -1 ? reader.text.length : close;
  append(reader, reader.text.slice(reader.at + 1, end));
  reader.at = end + 1;
}

function readDouble(reader: Reader): void {
  let at = reader.at + 1;
  let text = '';
  while (at < reader.text.length && reader.text[at] !== DOUBLE) {
    const next = reader.text[at + 1] ?? '';
    const isEscape = reader.text[at] === ESCAPE && DOUBLE_ESCAPES.has(next);
    text += isEscape ? next : (reader.text[at] ?? '');
    at += isEscape ? 2 : 1;
  }
  append(reader, text);
  reader.at = at + 1;
}

function readCharacter(reader: Reader): void {
  const character = reader.text[reader.at] ?? '';
  if (character === ESCAPE) {
    append(reader, reader.text[reader.at + 1] ?? '');
    reader.at += 2;
    return;
  }
  if (SEPARATORS.has(character)) endCommand(reader);
  else if (BLANK.test(character)) endWord(reader);
  else append(reader, character);
  reader.at += 1;
}

// Each command of a script, as its words.
export function shellCommands(text: string): string[][] {
  const reader: Reader = { text, at: 0, commands: [], words: [], word: null };
  while (reader.at < text.length) {
    const character = text[reader.at];
    if (character === SINGLE) readSingle(reader);
    else if (character === DOUBLE) readDouble(reader);
    else readCharacter(reader);
  }
  endCommand(reader);
  return reader.commands;
}
