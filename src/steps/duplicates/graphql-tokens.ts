// GraphQL as its lexer reads it: names, numbers, strings, `...` and single punctuators; a comment runs from `#` outside a string to the end of the line.
const GRAPHQL_TOKEN = /#[^\n]*|"""[\s\S]*?"""|"(?:[^"\\\n]|\\.)*"|\.\.\.|[_A-Za-z][_0-9A-Za-z]*|-?\d[\d.eE+-]*|\S/g;
const COMMENT = '#';

// One GraphQL token; `isSelection` when it stands in a selection set, outside variable definitions, arguments and directive arguments.
export type GraphqlToken = { offset: number; text: string; isSelection: boolean };

// Depth carried from one template part to the next, across `${…}` holes.
export type GraphqlState = { braces: number; parens: number };

const OPENERS: Record<string, keyof GraphqlState> = { '{': 'braces', '(': 'parens' };
const CLOSERS: Record<string, keyof GraphqlState> = { '}': 'braces', ')': 'parens' };

// The tokens of a GraphQL text from `from` to `to`, comments left out.
export function graphqlTokens(text: string, from: number, to: number, state: GraphqlState): GraphqlToken[] {
  const tokens: GraphqlToken[] = [];
  for (const match of text.slice(from, to).matchAll(GRAPHQL_TOKEN)) {
    const token = match[0];
    if (token.startsWith(COMMENT)) continue;
    const closer = CLOSERS[token];
    if (closer) state[closer] = Math.max(0, state[closer] - 1);
    tokens.push({ offset: from + match.index, text: token, isSelection: state.braces > 0 && state.parens === 0 });
    const opener = OPENERS[token];
    if (opener) state[opener] += 1;
  }
  return tokens;
}
