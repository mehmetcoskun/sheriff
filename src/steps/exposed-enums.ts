import { parseSource } from '#src/source/parse-source';
import { sourceFiles } from '#src/source/source-files';
import { field, isNode, nameOf, walk } from '#src/source/walk';
import { codeIndex, declarationOf } from '#src/steps/i18n/code-index';
import { moduleResolver } from '#src/steps/structure/module-resolver';
import type { App, Finding } from '#src/types';

const REGISTER = 'registerEnumType';
const ENUM_MEMBER = 'kullanılmayan enum üyesi: ';

// R6.2: an enum given to Nest GraphQL's registerEnumType is part of the API schema, so its members are used by the clients; by file and enum name.
export async function exposedEnums(app: App): Promise<Set<string>> {
  const sources = await Promise.all((await sourceFiles(app)).map((path) => parseSource(app.dir, path)));
  const index = codeIndex(sources, app.aliases, moduleResolver(app.dir));
  const exposed = new Set<string>();
  for (const file of index.files.values()) {
    walk(file.source.program, (node) => {
      const args = node.type === 'CallExpression' && nameOf(field(node, 'callee')) === REGISTER ? field(node, 'arguments') : null;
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
