// GraphQL as its lexer reads it: names, numbers, strings, `...` and single punctuators; a comment runs from `#` outside a string to the end of the line.
const GRAPHQL_TOKEN = /#[^\n]*|"""[\s\S]*?"""|"(?:[^"\\\n]|\\.)*"|\.\.\.|[_A-Za-z][_0-9A-Za-z]*|-?\d[\d.eE+-]*|\S/g;
const COMMENT = '#';
const NAME = /^[_A-Za-z]/;
// Definitions whose braces hold a selection set; `type`, `input`, `interface`, `enum`, `schema` and `extend` hold a schema's fields instead.
const OPERATIONS = new Set(['query', 'mutation', 'subscription', 'fragment']);
const OPEN_BRACE = '{';
const CLOSE_BRACE = '}';
const OPEN_PAREN = '(';
const CLOSE_PAREN = ')';

// One GraphQL token; `isSelection` when it stands in a selection set, outside variable definitions, arguments and directive arguments.
export type GraphqlToken = { offset: number; text: string; isSelection: boolean };

// What a template carries from one part to the next, across `${…}` holes: open braces (each a selection set or not), parenthesis depth and the keyword of the definition being read.
export type GraphqlState = { braces: boolean[]; parens: number; keyword: string | null };

export function graphqlState(): GraphqlState {
  return { braces: [], parens: 0, keyword: null };
}

function isSelection(state: GraphqlState): boolean {
  return state.braces.at(-1) === true && state.parens === 0;
}

// A brace opened at the top belongs to the definition its first word names (an anonymous `{ … }` is a query); one opened inside keeps its parent's kind.
function open(state: GraphqlState): void {
  const isTop = state.braces.length === 0;
  state.braces.push(isTop ? state.keyword === null || OPERATIONS.has(state.keyword) : state.braces.at(-1) === true);
}

function read(state: GraphqlState, token: string): void {
  if (token === OPEN_BRACE && state.parens === 0) open(state);
  if (token === OPEN_PAREN) state.parens += 1;
  if (state.braces.length === 0 && state.parens === 0 && state.keyword === null && NAME.test(token)) state.keyword = token;
}

// The tokens of a GraphQL text from `from` to `to`, comments left out.
export function graphqlTokens(text: string, from: number, to: number, state: GraphqlState): GraphqlToken[] {
  const tokens: GraphqlToken[] = [];
  for (const match of text.slice(from, to).matchAll(GRAPHQL_TOKEN)) {
    const token = match[0];
    if (token.startsWith(COMMENT)) continue;
    if (token === CLOSE_PAREN) state.parens = Math.max(0, state.parens - 1);
    if (token === CLOSE_BRACE && state.parens === 0) state.braces.pop();
    tokens.push({ offset: from + match.index, text: token, isSelection: isSelection(state) });
    read(state, token);
    // A definition ends where its outermost brace closes; the next word starts the next one.
    if (token === CLOSE_BRACE && state.braces.length === 0) state.keyword = null;
  }
  return tokens;
}
