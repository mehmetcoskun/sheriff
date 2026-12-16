import { CONST_KIND, MAX_ALIASES, REQUIRE } from '#src/source/known-names';
import { parseSource } from '#src/source/parse-source';
import { bindingOf } from '#src/source/scopes';
import { sourceFiles } from '#src/source/source-files';
import { field, isNode, nameOf, walk, type AstNode } from '#src/source/walk';
import { codeIndex, declarationOf } from '#src/steps/i18n/code-index';
import { children } from '#src/steps/i18n/key-sources';
import { moduleResolver } from '#src/steps/structure/module-resolver';
import type { App, Finding } from '#src/types';

const REGISTER = 'registerEnumType';
const GRAPHQL_PACKAGE = '@nestjs/graphql';
const ENUM_MEMBER = 'kullanılmayan enum üyesi: ';

// What an expression refers to through `const` aliases: `reg` in `const reg = registerEnumType`, `g` in `const g = graphql`; the import specifier it ends at, or null.
function importOf(expression: unknown, ancestors: AstNode[], depth: number): AstNode | null {
  if (!isNode(expression) || expression.type !== 'Identifier' || depth > MAX_ALIASES) return null;
  const binding = bindingOf(nameOf(expression) ?? '', ancestors);
  if (!binding) return null;
  const source = binding.statement.type === 'ImportDeclaration' ? field(binding.statement, 'source') : null;
  if (isNode(source)) return field(source, 'value') === GRAPHQL_PACKAGE ? binding.declaration : null;
  const isConst = binding.declaration.type === 'VariableDeclarator' && field(binding.statement, 'kind') === CONST_KIND;
  return isConst ? constOf(binding.declaration, nameOf(expression) ?? '', binding.scopes, depth + 1) : null;
}

// A `const` that holds registerEnumType: `const reg = registerEnumType`, or `const { registerEnumType: reg } = graphql` from the package as a whole.
function constOf(declarator: AstNode, name: string, scopes: AstNode[], depth: number): AstNode | null {
  const id = field(declarator, 'id');
  const init = field(declarator, 'init');
  if (!isNode(id)) return null;
  if (id.type === 'Identifier') return registerOf(init, scopes, depth);
  const taken = id.type === 'ObjectPattern' ? takenProperty(id, name) : null;
  return taken && nameOf(field(taken, 'key')) === REGISTER && isNamespace(init, scopes, depth) ? taken : null;
}

// The property of `{ registerEnumType: reg }` that binds the name, a default value included.
function takenProperty(pattern: AstNode, name: string): AstNode | null {
  const properties = field(pattern, 'properties');
  const found = (Array.isArray(properties) ? properties : []).find((property: unknown) => {
    if (!isNode(property) || property.type !== 'Property' || field(property, 'computed') === true) return false;
    const value = field(property, 'value');
    const bound = isNode(value) && value.type === 'AssignmentPattern' ? field(value, 'left') : value;
    return nameOf(bound) === name;
  });
  return isNode(found) ? found : null;
}

// The package as a whole: its namespace import (through `const` aliases), `require('@nestjs/graphql')` or `await import('@nestjs/graphql')`.
function isNamespace(expression: unknown, ancestors: AstNode[], depth: number): boolean {
  if (!isNode(expression)) return false;
  if (expression.type === 'AwaitExpression') return isNamespace(field(expression, 'argument'), ancestors, depth);
  if (expression.type === 'Identifier') return importOf(expression, ancestors, depth)?.type === 'ImportNamespaceSpecifier';
  const isLoad = expression.type === 'ImportExpression' || (expression.type === 'CallExpression' && nameOf(field(expression, 'callee')) === REQUIRE);
  const [first]: unknown[] = expression.type === 'ImportExpression' ? [field(expression, 'source')] : children(expression, 'arguments');
  return isLoad && isNode(first) && field(first, 'value') === GRAPHQL_PACKAGE;
}

// Nest GraphQL's registerEnumType by any of its names: imported, aliased on import, read from the package namespace, or held in a `const`.
function registerOf(expression: unknown, ancestors: AstNode[], depth: number): AstNode | null {
  if (!isNode(expression)) return null;
  if (expression.type === 'Identifier') return importOf(expression, ancestors, depth);
  const isMember = expression.type === 'MemberExpression' && field(expression, 'computed') !== true && nameOf(field(expression, 'property')) === REGISTER;
  const namespace = isMember ? importOf(field(expression, 'object'), ancestors, depth) : null;
  return namespace?.type === 'ImportNamespaceSpecifier' ? expression : null;
}

// Only Nest GraphQL's own registerEnumType counts; a local function of the same name registers nothing.
function isRegisterCall(node: AstNode, ancestors: AstNode[]): boolean {
  const found = node.type === 'CallExpression' ? registerOf(field(node, 'callee'), ancestors, 0) : null;
  if (found?.type === 'ImportSpecifier') return nameOf(field(found, 'imported')) === REGISTER;
  return found?.type === 'MemberExpression' || found?.type === 'Property';
}

// R6.2: an enum given to Nest GraphQL's registerEnumType is part of the API schema, so its members are used by the clients; by file and enum name.
export async function exposedEnums(app: App): Promise<Set<string>> {
  const sources = await Promise.all((await sourceFiles(app)).map((path) => parseSource(app, path)));
  const index = codeIndex(sources, app.aliases, moduleResolver(app.dir));
  const exposed = new Set<string>();
  for (const file of index.files.values()) {
    walk(file.source.program, (node, ancestors) => {
      const args = isRegisterCall(node, ancestors) ? field(node, 'arguments') : null;
      const [argument]: unknown[] = Array.isArray(args) ? args : [];
      const declaration = isNode(argument) && argument.type === 'Identifier' ? declarationOf({ node: argument, file }, index) : null;
      if (declaration?.node.type === 'TSEnumDeclaration') exposed.add(`${declaration.file.source.path}:${nameOf(field(declaration.node, 'id')) ?? ''}`);
    });
  }
  return exposed;
}

export function isExposedMember(finding: Finding, exposed: Set<string>): boolean {
  if (!finding.text.startsWith(ENUM_MEMBER)) return false;
  const [enumName = ''] = finding.text.slice(ENUM_MEMBER.length).split('.');
  return exposed.has(`${finding.file}:${enumName}`);
}
