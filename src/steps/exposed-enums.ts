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

// The import a name is bound to, when it comes from Nest GraphQL: `registerEnumType`, its alias, or the package namespace.
function graphqlImport(name: string, ancestors: AstNode[]): AstNode | null {
  const binding = bindingOf(name, ancestors);
  const source = binding?.statement.type === 'ImportDeclaration' ? field(binding.statement, 'source') : null;
  return binding && isNode(source) && field(source, 'value') === GRAPHQL_PACKAGE ? binding.declaration : null;
}

// Only Nest GraphQL's own registerEnumType counts; a local function of the same name registers nothing.
function isRegisterCall(node: AstNode, ancestors: AstNode[]): boolean {
  const callee = node.type === 'CallExpression' ? field(node, 'callee') : null;
  if (!isNode(callee)) return false;
  if (callee.type === 'Identifier') {
    const specifier = graphqlImport(nameOf(callee) ?? '', ancestors);
    return specifier?.type === 'ImportSpecifier' && nameOf(field(specifier, 'imported')) === REGISTER;
  }
  const object = callee.type === 'MemberExpression' && field(callee, 'computed') !== true ? field(callee, 'object') : null;
  if (!isNode(object) || nameOf(field(callee, 'property')) !== REGISTER) return false;
  return graphqlImport(nameOf(object) ?? '', ancestors)?.type === 'ImportNamespaceSpecifier';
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
