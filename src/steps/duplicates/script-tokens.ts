import { parseText, type ParsedSource } from '#src/source/parse-source';
import { bindingOf } from '#src/source/scopes';
import { field, nameOf, walk, type AstNode } from '#src/source/walk';

// One token of code, where it starts, and the local name it stands for when a consistent renaming may change it.
export type Token = { offset: number; text: string; local: string | null };

type Range = { start: number; end: number; isLiteral: boolean };

// Words and numbers are one token, every other visible character its own: `x(i+1)` and `x(i + 1)` read alike.
const CODE_TOKEN = /[\p{L}\p{N}_$]+|\S/gu;
// Names standing as keys are part of a shape, never a local binding: `a.prev`, `{ prev: 1 }`, `{ prev }`.
const KEY_FIELDS: Record<string, string> = {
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

// Strings, regular expressions and template text keep their content exactly; a local binding is one a function or block declares.
function sourceFacts(source: ParsedSource): { literals: Range[]; locals: Map<number, string> } {
  const literals: Range[] = [];
  const locals = new Map<number, string>();
  walk(source.program, (node, ancestors) => {
    const value = field(node, 'value');
    const isText = node.type === 'Literal' && (typeof value === 'string' || field(node, 'regex') !== undefined);
    if (isText || node.type === 'TemplateElement') literals.push({ start: node.start, end: node.end, isLiteral: true });
    const name = node.type === 'Identifier' ? nameOf(node) : null;
    if (name === null || isKey(node, ancestors.at(-1))) return;
    const binding = bindingOf(name, ancestors);
    if (binding && binding.scopes.at(-1)?.type !== 'Program') locals.set(node.start, name);
  });
  return { literals, locals };
}

function codeTokens(text: string, from: number, to: number, locals: Map<number, string>): Token[] {
  return [...text.slice(from, to).matchAll(CODE_TOKEN)].map((match) => {
    const offset = from + match.index;
    return { offset, text: match[0], local: locals.get(offset) ?? null };
  });
}

// A literal spanning lines is one token on each of its lines; the indentation of a line inside it is layout, the rest is kept as written.
function literalTokens(text: string, range: Range): Token[] {
  const parts = text.slice(range.start, range.end).split('\n');
  const tokens: Token[] = [];
  let offset = range.start;
  for (const part of parts) {
    const kept = parts.length > 1 ? part.trim() : part;
    if (kept !== '') tokens.push({ offset: offset + part.indexOf(kept), text: kept, local: null });
    offset += part.length + 1;
  }
  return tokens;
}

// The tokens of a script with comments and import or re-export statements left out, and the parsed source for line numbers.
export function scriptTokens(path: string, text: string): { tokens: Token[]; source: ParsedSource } {
  const source = parseText(path, text);
  const { literals, locals } = sourceFacts(source);
  const skipped: Range[] = [...source.comments, ...source.program.body.filter(isImportStatement)].map(({ start, end }) => ({ start, end, isLiteral: false }));
  const ranges = [...skipped, ...literals].sort((left, right) => left.start - right.start);
  const tokens: Token[] = [];
  let position = 0;
  for (const range of ranges) {
    if (range.start < position) continue;
    tokens.push(...codeTokens(text, position, range.start, locals));
    if (range.isLiteral) tokens.push(...literalTokens(text, range));
    position = range.end;
  }
  tokens.push(...codeTokens(text, position, text.length, locals));
  return { tokens, source };
}
