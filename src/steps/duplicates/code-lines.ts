import { scriptTokens, type Token } from './script-tokens';

// One line of code as tokens: `text` exactly, `shape` with local bindings standing as one placeholder, `locals` the names in their order.
export type CodeLine = { line: number; text: string; shape: string; locals: string[] };

const LOCAL = '$L';
const SPACE = ' ';
// A line that only closes what an earlier one opened or holds punctuation alone says nothing about a copy: `});`, `</Tag>`, `return (`, `) : (`.
const CLOSING_TAG = /< \/(?: [\w$]+(?: [.:-] [\w$]+)*)? >/g;
const RETURN = /\breturn\b/g;
const WORD = /[\p{L}\p{N}_$]/u;
const GRAPHQL_FILE = /\.(graphql|gql)$/;
// A GraphQL comment runs from `#` to the end of the line.
const GRAPHQL_COMMENT = /#.*$/;
const GRAPHQL_TOKEN = /[\p{L}\p{N}_$]+|"(?:[^"\\]|\\.)*"|\S/gu;

function isMeaningful(text: string): boolean {
  return WORD.test(text.replace(CLOSING_TAG, '').replace(RETURN, ''));
}

function graphqlLines(text: string): Map<number, Token[]> {
  const lines = new Map<number, Token[]>();
  text.split('\n').forEach((raw, index) => {
    const tokens = [...raw.replace(GRAPHQL_COMMENT, '').matchAll(GRAPHQL_TOKEN)].map((match) => ({ offset: match.index, text: match[0], local: null }));
    if (tokens.length > 0) lines.set(index + 1, tokens);
  });
  return lines;
}

function scriptLines(path: string, text: string): Map<number, Token[]> {
  const { tokens, source } = scriptTokens(path, text);
  const lines = new Map<number, Token[]>();
  for (const token of tokens) {
    const line = source.lineOf(token.offset);
    const found = lines.get(line);
    if (found) found.push(token);
    else lines.set(line, [token]);
  }
  return lines;
}

// The lines of a file that carry code, each with its line number: what a copy is made of.
export function codeLines(path: string, text: string): CodeLine[] {
  const lines = GRAPHQL_FILE.test(path) ? graphqlLines(text) : scriptLines(path, text);
  return [...lines].flatMap(([line, tokens]) => {
    const exact = tokens.map((token) => token.text).join(SPACE);
    if (!isMeaningful(exact)) return [];
    const shape = tokens.map((token) => (token.local === null ? token.text : LOCAL)).join(SPACE);
    return [{ line, text: exact, shape, locals: tokens.flatMap((token) => (token.local === null ? [] : [token.local])) }];
  });
}
