import { parseText, type ParsedSource, type SourceMode } from '#src/source/parse-source';
import { bindingOf } from '#src/source/scopes';
import { field, isNode, nameOf, walk, type AstNode, type FieldName } from '#src/source/walk';
import { graphqlState, graphqlTokens, type GraphqlState } from './graphql-tokens';

// One token of code, where it starts, the local name it stands for when a consistent renaming may change it, and whether it makes its line count.
export type Token = { offset: number; text: string; local: string | null; isCounted: boolean };

// Text skipped, kept as written, or read as GraphQL with the depth its template carries across `${…}` holes.
type Range = { start: number; end: number; kind: 'skip' | 'literal' | 'graphql'; state?: GraphqlState };

const GRAPHQL_TAGS = new Set(['gql', 'graphql']);

// ECMAScript's punctuators of more than one character, longest first, so `a++ + b` and `a + ++b` stay apart; a name is one token, any other visible character its own: `x(i+1)` and `x(i + 1)` read alike.
const CODE_TOKEN =
  />>>=|\.\.\.|===|!==|\*\*=|<<=|>>=|>>>|&&=|\|\|=|\?\?=|=>|==|!=|<=|>=|&&|\|\||\?\?|\?\.(?!\d)|\+\+|--|\+=|-=|\*=|\/=|%=|&=|\|=|\^=|<<|>>|\*\*|[\p{L}\p{N}_$]+|\S/gu;
// Names standing as keys are part of a shape, never a local binding: `a.prev`, `{ prev: 1 }`, `{ prev }`.
const KEY_FIELDS: Record<string, FieldName> = {
  MemberExpression: 'property',
  Property: 'key',
  PropertyDefinition: 'key',
  MethodDefinition: 'key',
  TSPropertySignature: 'key',
};

function isImportStatement(statement: AstNode): boolean {
  if (statement.type === 'ImportDeclaration') return true;
  const isExport = statement.type === 'ExportNamedDeclaration' || statement.type === 'ExportAllDeclaration';
  return isExport && field(statement, 'source') !== null;
}

function isKey(node: AstNode, parent: AstNode | undefined): boolean {
  if (!parent) return false;
  if (parent.type === 'Property' && field(parent, 'shorthand') === true) return true;
  const key = KEY_FIELDS[parent.type];
  return key !== undefined && field(parent, key) === node && field(parent, 'computed') !== true;
}

// A template a `gql` or `graphql` tag or call reads: `gql\`…\``, `graphql(\`…\`)`.
function isGraphqlTemplate(node: AstNode, parent: AstNode | undefined): boolean {
  if (node.type !== 'TemplateLiteral' || !parent) return false;
  const isRead = parent.type === 'TaggedTemplateExpression' || parent.type === 'CallExpression';
  const head = field(parent, parent.type === 'TaggedTemplateExpression' ? 'tag' : 'callee');
  return isRead && isNode(head) && GRAPHQL_TAGS.has(nameOf(head) ?? '');
}

function templateRanges(template: AstNode): Range[] {
  const state = graphqlState();
  const quasis = field(template, 'quasis');
  return (Array.isArray(quasis) ? quasis.filter(isNode) : []).map((quasi) => ({ start: quasi.start, end: quasi.end, kind: 'graphql', state }));
}

// Strings, regular expressions and template text keep their content exactly, GraphQL templates are lexed; a local binding is one a function or block declares.
function sourceFacts(source: ParsedSource): { literals: Range[]; locals: Map<number, string> } {
  const literals: Range[] = [];
  const graphql = new Set<number>();
  const locals = new Map<number, string>();
  walk(source.program, (node, ancestors) => {
    if (isGraphqlTemplate(node, ancestors.at(-1))) {
      const ranges = templateRanges(node);
      ranges.forEach((range) => graphql.add(range.start));
      literals.push(...ranges);
    }
    const value = field(node, 'value');
    // Strings, numbers (`1_000`, `0x1f`, `1e3`, `10n`) and regular expressions are kept exactly as written.
    const isText = node.type === 'Literal' && value !== null && typeof value !== 'boolean';
    const isPlainTemplate = node.type === 'TemplateElement' && !graphql.has(node.start);
    if (isText || isPlainTemplate) literals.push({ start: node.start, end: node.end, kind: 'literal' });
    const name = node.type === 'Identifier' ? nameOf(node) : null;
    if (name === null || isKey(node, ancestors.at(-1))) return;
    const binding = bindingOf(name, ancestors);
    // A local is known by its declaration, so two block-scoped `x` in one function are two names, as `x` and `y` would be.
    if (binding && binding.scopes.at(-1)?.type !== 'Program') locals.set(node.start, `${name}@${String(binding.declaration.start)}`);
  });
  return { literals, locals };
}

function codeTokens(text: string, from: number, to: number, locals: Map<number, string>): Token[] {
  return [...text.slice(from, to).matchAll(CODE_TOKEN)].map((match) => {
    const offset = from + match.index;
    return { offset, text: match[0], local: locals.get(offset) ?? null, isCounted: true };
  });
}

// A literal spanning lines is one token on each of its lines, its content kept whole, the spaces inside a template line included.
function literalTokens(text: string, range: Range): Token[] {
  const tokens: Token[] = [];
  let offset = range.start;
  for (const part of text.slice(range.start, range.end).split('\n')) {
    if (part.trim() !== '') tokens.push({ offset, text: part, local: null, isCounted: true });
    offset += part.length + 1;
  }
  return tokens;
}

// The tokens of a script with comments and import or re-export statements left out, and the parsed source for line numbers.
export function scriptTokens(path: string, text: string, mode: SourceMode): { tokens: Token[]; source: ParsedSource } {
  const source = parseText(path, text, mode);
  const { literals, locals } = sourceFacts(source);
  const skipped: Range[] = [...source.comments, ...source.program.body.filter(isImportStatement)].map(({ start, end }) => ({ start, end, kind: 'skip' }));
  const ranges = [...skipped, ...literals].sort((left, right) => left.start - right.start);
  const tokens: Token[] = [];
  let position = 0;
  for (const range of ranges) {
    if (range.start < position) continue;
    tokens.push(...codeTokens(text, position, range.start, locals));
    if (range.kind === 'literal') tokens.push(...literalTokens(text, range));
    if (range.state)
      tokens.push(...graphqlTokens(text, range.start, range.end, range.state).map((token) => ({ ...token, local: null, isCounted: token.isSelection })));
    position = range.end;
  }
  tokens.push(...codeTokens(text, position, text.length, locals));
  return { tokens, source };
}
