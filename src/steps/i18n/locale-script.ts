import { DEFAULT_EXPORT } from '#src/source/known-names';
import type { JsonValue } from '#src/source/parse-jsonc';
import { parseText, type ParsedSource, type SourceMode } from '#src/source/parse-source';
import { field, isNode, nameOf, type AstNode } from '#src/source/walk';

// A translation module read without running it: its messages, a file holding no messages of its own, or a reason it cannot be read.
export type ScriptMessages = { messages: JsonValue; lines: Map<string, number> } | { isGathering: true } | { problem: string };
// The name of the translation file an import request loads (`./cart.json` → `cart`), or null when it is not one of the inventory's translation files.
export type TranslationImport = (request: string) => string | null;

// A value another module holds, by the request that loads it.
class Imported {
  constructor(readonly request: string) {}
}
type Value = JsonValue | Imported;
type Scope = {
  constants: Map<string, AstNode>;
  imports: Map<string, string>;
  translationFile: TranslationImport;
  lines: Lines;
  lineOf: (offset: number) => number;
};

const TRANSPARENT = new Set(['ParenthesizedExpression', 'TSAsExpression', 'TSSatisfiesExpression', 'TSNonNullExpression']);
const TYPE_ONLY = new Set(['TSTypeAliasDeclaration', 'TSInterfaceDeclaration', 'ImportDeclaration']);

class Unreadable extends Error {}

// The line each message object's keys are written on, so an unused key can be shown where it stands; spreads carry their lines along.
type Lines = WeakMap<object, Map<string, number>>;

function unwrapped(node: AstNode): AstNode {
  const inner = field(node, 'expression');
  return TRANSPARENT.has(node.type) && isNode(inner) ? unwrapped(inner) : node;
}

function scopeOf(source: ParsedSource, translationFile: TranslationImport): Scope {
  const constants = new Map<string, AstNode>();
  for (const statement of source.program.body) {
    const declaration = statement.type === 'ExportNamedDeclaration' ? statement.declaration : statement;
    if (declaration?.type !== 'VariableDeclaration' || declaration.kind !== 'const') continue;
    for (const declarator of declaration.declarations)
      if (declarator.id.type === 'Identifier' && declarator.init) constants.set(declarator.id.name, declarator.init);
  }
  const imports = new Map(source.module.staticImports.flatMap((entry) => entry.entries.map((part) => [part.localName.value, entry.moduleRequest.value])));
  return { constants, imports, translationFile, lines: new WeakMap(), lineOf: source.lineOf };
}

function propertyKey(property: AstNode): string {
  const key = field(property, 'key');
  const literal = isNode(key) ? field(key, 'value') : null;
  if (field(property, 'computed') !== true) return nameOf(key) ?? '';
  if (typeof literal === 'string') return literal;
  throw new Unreadable('anahtarı çalışırken hesaplanan bir alan var');
}

// `{ cart }` with `import cart from './cart.json'` gathers a file of the inventory under its own name; anything else imported is out of reach.
function gathered(key: string, value: Imported, scope: Scope): void {
  const file = scope.translationFile(value.request);
  if (file === null) throw new Unreadable(`${key} başka modülden geliyor (${value.request})`);
  if (file !== key) throw new Unreadable(`${key} alanı ${value.request} dosyasını başka adla topluyor`);
}

function objectValue(node: AstNode, scope: Scope, seen: Set<string>): JsonValue {
  const properties = field(node, 'properties');
  const messages: Record<string, JsonValue> = {};
  const lines = new Map<string, number>();
  scope.lines.set(messages, lines);
  for (const property of Array.isArray(properties) ? properties.filter(isNode) : []) {
    if (property.type === 'SpreadElement') {
      const spread = evaluate(field(property, 'argument'), scope, seen);
      if (spread instanceof Imported) throw new Unreadable(`yayılan değer başka modülden geliyor (${spread.request})`);
      if (typeof spread !== 'object' || spread === null || Array.isArray(spread)) throw new Unreadable('yayılan değer bir nesne değil');
      Object.assign(messages, spread);
      for (const [key, line] of scope.lines.get(spread) ?? []) lines.set(key, line);
      continue;
    }
    const key = propertyKey(property);
    const value = evaluate(field(property, 'value'), scope, seen);
    // A gathered file is read on its own, under its own name.
    if (value instanceof Imported) gathered(key, value, scope);
    else {
      messages[key] = value;
      lines.set(key, scope.lineOf(property.start));
    }
  }
  return messages;
}

function constantValue(name: string, scope: Scope, seen: Set<string>): Value {
  const request = scope.imports.get(name);
  if (request !== undefined) return new Imported(request);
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

// Every leaf key's line, by its dotted path.
function keyLines(value: JsonValue, lines: Lines, prefix = '', found = new Map<string, number>()): Map<string, number> {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) return found;
  for (const [key, child] of Object.entries(value)) {
    const path = prefix ? `${prefix}.${key}` : key;
    const line = lines.get(value)?.get(key);
    if (typeof child === 'object' && child !== null && !Array.isArray(child)) keyLines(child, lines, path, found);
    else if (line !== undefined) found.set(path, line);
  }
  return found;
}

function templateText(node: AstNode): string {
  const quasis = field(node, 'quasis');
  const [quasi] = Array.isArray(quasis) ? quasis : [];
  const value: unknown = isNode(quasi) ? field(quasi, 'value') : null;
  const cooked = typeof value === 'object' && value !== null && 'cooked' in value ? value.cooked : '';
  return typeof cooked === 'string' ? cooked : '';
}

// `export { default } from './tr.json'` passes a translation file on; from anywhere else it is out of reach.
function reExportProblem(statement: AstNode, scope: Scope): string | null {
  const request = nameOf(field(statement, 'source'));
  const specifiers = field(statement, 'specifiers');
  const isDefault = Array.isArray(specifiers) && specifiers.some((part: unknown) => isNode(part) && nameOf(field(part, 'exported')) === DEFAULT_EXPORT);
  return request !== null && isDefault && scope.translationFile(request) === null ? `default export başka modülden geliyor (${request})` : null;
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

function withoutDefault(source: ParsedSource, scope: Scope): ScriptMessages {
  if (!source.program.body.every(isDeclarationOnly)) return { problem: 'default export yok' };
  const problem = source.program.body.map((statement) => reExportProblem(statement, scope)).find((found) => found !== null);
  return problem ? { problem } : { isGathering: true };
}

// `export default { … }` or `export default tr` with `const tr = { … }`; a file of types, or one gathering inventory files, holds no messages itself.
export function scriptMessages(path: string, text: string, translationFile: TranslationImport, mode: SourceMode): ScriptMessages {
  const source = parseText(path, text, mode);
  const [error] = source.errors;
  if (error !== undefined) return { problem: `sözdizimi hatası: ${error.message} (satır ${String(source.lineOf(error.offset))})` };
  const scope = scopeOf(source, translationFile);
  const exported = defaultExport(source);
  if (!exported) return withoutDefault(source, scope);
  try {
    const value = evaluate(exported, scope, new Set());
    if (value instanceof Imported) throw new Unreadable(`default export başka modülden geliyor (${value.request})`);
    return { messages: value, lines: keyLines(value, scope.lines) };
  } catch (error) {
    if (error instanceof Unreadable) return { problem: error.message };
    throw error;
  }
}
