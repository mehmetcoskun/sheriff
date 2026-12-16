import { parseSource } from '#src/source/parse-source';
import { bindingOf } from '#src/source/scopes';
import { sourceFiles } from '#src/source/source-files';
import { field, isNode, nameOf, walk, type AstNode } from '#src/source/walk';
import { codeIndex, declarationOf } from '#src/steps/i18n/code-index';
import { moduleResolver } from '#src/steps/structure/module-resolver';
import type { App, Finding } from '#src/types';

const REGISTER = 'registerEnumType';
const GRAPHQL_PACKAGE = '@nestjs/graphql';
const ENUM_MEMBER = 'kullanılmayan enum üyesi: ';

// A `const` alias is followed this many steps back to its import; a longer chain is no registration anyone writes.
const MAX_ALIASES = 8;

// What an expression refers to through `const` aliases: `reg` in `const reg = registerEnumType`, `g` in `const g = graphql`; the import specifier it ends at, or null.
function importOf(expression: unknown, ancestors: AstNode[], depth: number): AstNode | null {
  if (!isNode(expression) || expression.type !== 'Identifier' || depth > MAX_ALIASES) return null;
  const binding = bindingOf(nameOf(expression) ?? '', ancestors);
  if (!binding) return null;
  const source = binding.statement.type === 'ImportDeclaration' ? field(binding.statement, 'source') : null;
  if (isNode(source)) return field(source, 'value') === GRAPHQL_PACKAGE ? binding.declaration : null;
  const id = field(binding.declaration, 'id');
  const isConstAlias =
    binding.declaration.type === 'VariableDeclarator' && field(binding.statement, 'kind') === 'const' && isNode(id) && id.type === 'Identifier';
  return isConstAlias ? registerOf(field(binding.declaration, 'init'), binding.scopes, depth + 1) : null;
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
  return found?.type === 'MemberExpression';
}

// R6.2: an enum given to Nest GraphQL's registerEnumType is part of the API schema, so its members are used by the clients; by file and enum name.
export async function exposedEnums(app: App): Promise<Set<string>> {
  const sources = await Promise.all((await sourceFiles(app)).map((path) => parseSource(app.dir, path)));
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
