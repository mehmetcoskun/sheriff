import type { JsonValue } from '#src/source/parse-jsonc';
import { parseText, type ParsedSource } from '#src/source/parse-source';
import { field, isNode, nameOf, type AstNode } from '#src/source/walk';

// A translation module read without running it: its messages, a file that only gathers other files, or a reason it cannot be read.
export type ScriptMessages = { messages: JsonValue } | { isGathering: true } | { problem: string };

// A value that comes from another module; a file made only of these gathers translations kept elsewhere.
const IMPORTED = Symbol('imported');
type Value = JsonValue | typeof IMPORTED;
type Scope = { constants: Map<string, AstNode>; imports: Set<string> };

const TRANSPARENT = new Set(['ParenthesizedExpression', 'TSAsExpression', 'TSSatisfiesExpression', 'TSNonNullExpression']);
const TYPE_ONLY = new Set(['TSTypeAliasDeclaration', 'TSInterfaceDeclaration', 'ImportDeclaration']);

class Unreadable extends Error {}

function unwrapped(node: AstNode): AstNode {
  const inner = field(node, 'expression');
  return TRANSPARENT.has(node.type) && isNode(inner) ? unwrapped(inner) : node;
}

function scopeOf(source: ParsedSource): Scope {
  const constants = new Map<string, AstNode>();
  for (const statement of source.program.body) {
    const declaration = statement.type === 'ExportNamedDeclaration' ? statement.declaration : statement;
    if (declaration?.type !== 'VariableDeclaration' || declaration.kind !== 'const') continue;
    for (const declarator of declaration.declarations)
      if (declarator.id.type === 'Identifier' && declarator.init) constants.set(declarator.id.name, declarator.init);
  }
  const imports = new Set(source.module.staticImports.flatMap((entry) => entry.entries.map((part) => part.localName.value)));
  return { constants, imports };
}

function propertyKey(property: AstNode): string | null {
  if (field(property, 'computed') === true) return null;
  const key = field(property, 'key');
  return isNode(key) ? nameOf(key) : null;
}

function objectValue(node: AstNode, scope: Scope, seen: Set<string>): Value {
  const properties = field(node, 'properties');
  const messages: Record<string, JsonValue> = {};
  let isOnlyImported = Array.isArray(properties) && properties.length > 0;
  for (const property of Array.isArray(properties) ? properties.filter(isNode) : []) {
    const isSpread = property.type === 'SpreadElement';
    const value = evaluate(field(property, isSpread ? 'argument' : 'value'), scope, seen);
    isOnlyImported &&= value === IMPORTED;
    if (value === IMPORTED) continue;
    const key = isSpread ? null : propertyKey(property);
    if (isSpread && typeof value === 'object' && value !== null && !Array.isArray(value)) Object.assign(messages, value);
    // A computed key is chosen at run time and names no translation.
    else if (key !== null) messages[key] = value;
  }
  return isOnlyImported ? IMPORTED : messages;
}

function constantValue(name: string, scope: Scope, seen: Set<string>): Value {
  if (scope.imports.has(name)) return IMPORTED;
  const init = scope.constants.get(name);
  if (!init || seen.has(name)) throw new Unreadable(`${name} aynı dosyada sabit değil`);
  return evaluate(init, scope, new Set([...seen, name]));
}

function evaluate(value: unknown, scope: Scope, seen: Set<string>): Value {
  if (!isNode(value)) throw new Unreadable('değer yok');
  const node = unwrapped(value);
  const literal = field(node, 'value');
  if (node.type === 'Literal' && typeof literal === 'string') return literal;
  const expressions = field(node, 'expressions');
  if (node.type === 'TemplateLiteral' && Array.isArray(expressions) && expressions.length === 0) return templateText(node);
  if (node.type === 'ObjectExpression') return objectValue(node, scope, seen);
  if (node.type === 'Identifier') return constantValue(nameOf(node) ?? '', scope, seen);
  throw new Unreadable(`${node.type} statik bir metin değil`);
}

function templateText(node: AstNode): string {
  const quasis = field(node, 'quasis');
  const [quasi] = Array.isArray(quasis) ? quasis : [];
  const value: unknown = isNode(quasi) ? field(quasi, 'value') : null;
  const cooked = typeof value === 'object' && value !== null && 'cooked' in value ? value.cooked : '';
  return typeof cooked === 'string' ? cooked : '';
}

// Types, imports and re-exports hold no messages; an exported value does.
function isDeclarationOnly(statement: AstNode): boolean {
  if (TYPE_ONLY.has(statement.type)) return true;
  if (statement.type !== 'ExportNamedDeclaration') return false;
  const declaration = field(statement, 'declaration');
  return !isNode(declaration) || TYPE_ONLY.has(declaration.type);
}

function defaultExport(source: ParsedSource): AstNode | null {
  for (const statement of source.program.body) if (statement.type === 'ExportDefaultDeclaration') return statement.declaration;
  return null;
}

// `export default { … }` or `export default tr` with `const tr = { … }`; a file of types or imports only holds no messages itself.
export function scriptMessages(path: string, text: string): ScriptMessages {
  const source = parseText(path, text);
  const exported = defaultExport(source);
  if (!exported) {
    return source.program.body.every(isDeclarationOnly) ? { isGathering: true } : { problem: 'default export yok' };
  }
  try {
    const value = evaluate(exported, scopeOf(source), new Set());
    return value === IMPORTED ? { isGathering: true } : { messages: value };
  } catch (error) {
    if (error instanceof Unreadable) return { problem: error.message };
    throw error;
  }
}
