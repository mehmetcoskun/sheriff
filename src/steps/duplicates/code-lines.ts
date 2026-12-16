import type { SourceMode } from '#src/source/parse-source';
import { graphqlState, graphqlTokens } from './graphql-tokens';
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

function isMeaningful(text: string): boolean {
  return WORD.test(text.replace(CLOSING_TAG, '').replace(RETURN, ''));
}

function byLine(tokens: Token[], lineOf: (offset: number) => number): Map<number, Token[]> {
  const lines = new Map<number, Token[]>();
  for (const token of tokens) {
    const line = lineOf(token.offset);
    const found = lines.get(line);
    if (found) found.push(token);
    else lines.set(line, [token]);
  }
  return lines;
}

function graphqlLines(text: string): Map<number, Token[]> {
  const starts = [0, ...[...text.matchAll(/\n/g)].map((match) => match.index + 1)];
  const lineOf = (offset: number): number => starts.findLastIndex((start) => start <= offset) + 1;
  const tokens = graphqlTokens(text, 0, text.length, graphqlState()).map((token) => ({ ...token, local: null, isCounted: token.isSelection }));
  return byLine(tokens, lineOf);
}

function scriptLines(path: string, text: string, mode: SourceMode): Map<number, Token[]> {
  const { tokens, source } = scriptTokens(path, text, mode);
  return byLine(tokens, (offset) => source.lineOf(offset));
}

// The lines of a file that carry code, each with its line number: what a copy is made of; in GraphQL only selection lines carry it, never variable definitions or arguments.
export function codeLines(path: string, text: string, mode: SourceMode): CodeLine[] {
  const lines = GRAPHQL_FILE.test(path) ? graphqlLines(text) : scriptLines(path, text, mode);
  return [...lines].flatMap(([line, tokens]) => {
    const exact = tokens.map((token) => token.text).join(SPACE);
    const counted = tokens.flatMap((token) => (token.isCounted ? [token.text] : [])).join(SPACE);
    if (!isMeaningful(counted)) return [];
    const shape = tokens.map((token) => (token.local === null ? token.text : LOCAL)).join(SPACE);
    return [{ line, text: exact, shape, locals: tokens.flatMap((token) => (token.local === null ? [] : [token.local])) }];
  });
}
