import { REQUIRE } from '#src/source/known-names';
import type { ParsedSource } from '#src/source/parse-source';
import { bindingOf, isShadowed } from '#src/source/scopes';
import { field, isNode, nameOf, walk, type AstNode, type FieldName } from '#src/source/walk';

export type ImportSite = { request: string; start: number };

const MOCK_OBJECTS = new Set(['vi', 'jest']);
const MOCK_PACKAGES = new Set(['vitest', '@jest/globals', 'bun:test']);
const MOCK_METHODS = new Set(['mock', 'doMock', 'unmock', 'doUnmock', 'importActual', 'importMock', 'requireActual', 'requireMock', 'createMockFromModule']);
const REQUIRE_METHODS = new Set(['resolve']);
const GLOB_METHODS = new Set(['glob', 'globEager']);
const META_OBJECT = 'import';
const GLOB_NEGATION = /^!/;
// Nodes whose one field is the module path, as opposed to calls whose first argument is.
const REQUEST_FIELDS: Record<string, FieldName> = { ImportExpression: 'source', TSImportType: 'source', TSExternalModuleReference: 'expression' };

// Wrappers that leave the value as it is: `('../a')`, `'../a' as const`, `'../a' satisfies string`, `<string>'../a'`.
const TRANSPARENT = new Set(['ParenthesizedExpression', 'TSAsExpression', 'TSSatisfiesExpression', 'TSNonNullExpression', 'TSTypeAssertion']);

function unwrapped(node: AstNode): AstNode {
  const inner = field(node, 'expression');
  return TRANSPARENT.has(node.type) && isNode(inner) ? unwrapped(inner) : node;
}

function templateString(node: AstNode): string | null {
  const quasis = field(node, 'quasis');
  const expressions = field(node, 'expressions');
  if (!Array.isArray(quasis) || !Array.isArray(expressions)) return null;
  const values = expressions.map((expression: unknown) => staticString(expression));
  if (values.some((value) => value === null)) return null;
  return quasis.map((quasi: unknown, index) => `${cookedOf(quasi)}${values[index] ?? ''}`).join('');
}

function cookedOf(quasi: unknown): string {
  const value = isNode(quasi) ? field(quasi, 'value') : null;
  const cooked = typeof value === 'object' && value !== null && 'cooked' in value ? value.cooked : '';
  return typeof cooked === 'string' ? cooked : '';
}

// A string the code fixes before it runs: a literal, a template or a `+` of them, however wrapped.
function staticString(value: unknown): string | null {
  if (!isNode(value)) return null;
  const node = unwrapped(value);
  if (node.type === 'Literal') {
    const literal = field(node, 'value');
    return typeof literal === 'string' ? literal : null;
  }
  if (node.type === 'TemplateLiteral') return templateString(node);
  if (node.type !== 'BinaryExpression' || field(node, 'operator') !== '+') return null;
  const left = staticString(field(node, 'left'));
  const right = staticString(field(node, 'right'));
  return left === null || right === null ? null : `${left}${right}`;
}

// `vi.mock` and `vi['mock']` name the same method.
function memberName(callee: AstNode): { object: string; property: string } | null {
  if (callee.type !== 'MemberExpression') return null;
  const property = field(callee, 'computed') === true ? staticString(field(callee, 'property')) : nameOf(field(callee, 'property'));
  const wrapped = field(callee, 'object');
  const object = isNode(wrapped) ? unwrapped(wrapped) : null;
  if (property === null || object === null) return null;
  if (object.type === 'Identifier') return { object: nameOf(object) ?? '', property };
  const meta = object.type === 'MetaProperty' ? nameOf(field(object, 'meta')) : null;
  return meta === null ? null : { object: meta, property };
}

// The global or test-runner name the call goes through; a parameter or local of the same name is something else.
function moduleCallee(callee: AstNode): string | null {
  if (callee.type === 'Identifier') return nameOf(callee) === REQUIRE ? REQUIRE : null;
  const member = memberName(callee);
  if (!member) return null;
  if (member.object === REQUIRE) return REQUIRE_METHODS.has(member.property) ? REQUIRE : null;
  if (member.object === META_OBJECT) return GLOB_METHODS.has(member.property) ? META_OBJECT : null;
  return MOCK_METHODS.has(member.property) ? member.object : null;
}

// import.meta.glob takes one pattern or a list of them, each possibly negated with `!`.
function callRequests(argument: unknown): string[] {
  const node = isNode(argument) ? unwrapped(argument) : null;
  const elements = node?.type === 'ArrayExpression' ? field(node, 'elements') : null;
  if (Array.isArray(elements)) return elements.flatMap((element: unknown) => staticString(element) ?? []);
  const request = staticString(argument);
  return request === null ? [] : [request];
}

// `vi` as the runner's global or imported from it, under any name; a local object called `vi` is something else.
function isMockObject(name: string, ancestors: AstNode[]): boolean {
  const binding = bindingOf(name, ancestors);
  if (binding === null) return MOCK_OBJECTS.has(name);
  const imported = binding.statement.type === 'ImportDeclaration' ? nameOf(field(binding.declaration, 'imported')) : null;
  return MOCK_PACKAGES.has(nameOf(field(binding.statement, 'source')) ?? '') && MOCK_OBJECTS.has(imported ?? '');
}

function isModuleCall(name: string, ancestors: AstNode[]): boolean {
  if (name === META_OBJECT) return true;
  return name === REQUIRE ? !isShadowed(name, ancestors) : isMockObject(name, ancestors);
}

function callSites(node: AstNode, ancestors: AstNode[]): string[] {
  const callee = field(node, 'callee');
  const name = isNode(callee) ? moduleCallee(unwrapped(callee)) : null;
  if (name === null || !isModuleCall(name, ancestors)) return [];
  const args = field(node, 'arguments');
  return callRequests(Array.isArray(args) ? args[0] : undefined);
}

function nodeRequests(node: AstNode, ancestors: AstNode[]): string[] {
  if (node.type === 'CallExpression') return callSites(node, ancestors);
  const key = REQUEST_FIELDS[node.type];
  const request = key === undefined ? null : staticString(field(node, key));
  return request === null ? [] : [request];
}

function codeSites(source: ParsedSource): ImportSite[] {
  const sites: ImportSite[] = [];
  walk(source.program, (node, ancestors) => {
    for (const request of nodeRequests(node, ancestors)) sites.push({ request: request.replace(GLOB_NEGATION, ''), start: node.start });
  });
  return sites;
}

// Every place a module path is written: imports, re-exports, dynamic imports, require, test mocks, globs and type imports.
export function importSites(source: ParsedSource): ImportSite[] {
  const imports = source.module.staticImports.map((entry) => ({ request: entry.moduleRequest.value, start: entry.start }));
  const reexports = source.module.staticExports.flatMap((entry) =>
    entry.entries.flatMap((part) => (part.moduleRequest ? [{ request: part.moduleRequest.value, start: entry.start }] : [])),
  );
  const sites = [...imports, ...reexports, ...codeSites(source)].sort((left, right) => left.start - right.start);
  return sites.filter((site, index) => sites.findIndex((other) => other.start === site.start && other.request === site.request) === index);
}
