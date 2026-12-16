import type { ParsedSource } from '#src/source/parse-source';
import { field, isNode, nameOf, walk, type AstNode } from '#src/source/walk';
import type { Finding } from '#src/types';

// KK 13/29: names are English; a letter outside ASCII, such as a Turkish one, gives a name away as written in another language.
const NON_ASCII = /\P{ASCII}/u;
const MESSAGE = 'ad İngilizce olmalı (ASCII dışı harf)';
const FUNCTIONS = new Set(['FunctionDeclaration', 'FunctionExpression', 'ArrowFunctionExpression']);
// Declarations whose own name sits in `id`.
const NAMED_BY_ID = new Set([
  'ClassDeclaration',
  'ClassExpression',
  'TSTypeAliasDeclaration',
  'TSInterfaceDeclaration',
  'TSEnumDeclaration',
  'TSEnumMember',
  'TSModuleDeclaration',
]);
// Members a class or type declares by name; an object literal's keys are data and stay free.
const NAMED_BY_KEY = new Set(['PropertyDefinition', 'MethodDefinition', 'AccessorProperty', 'TSPropertySignature', 'TSMethodSignature']);
// A library's import keeps its own name; only a name the author chose counts.
const CHOSEN_IMPORTS = new Set(['ImportDefaultSpecifier', 'ImportNamespaceSpecifier']);

type Named = { name: string; start: number };

function literalName(node: unknown): Named[] {
  if (!isNode(node)) return [];
  const name = node.type === 'Literal' ? field(node, 'value') : nameOf(node);
  return typeof name === 'string' ? [{ name, start: node.start }] : [];
}

// Where a pattern goes on to bind names: a default's target, a rest's argument, every element and property value.
const PATTERN_PARTS: Record<string, string[]> = {
  AssignmentPattern: ['left'],
  RestElement: ['argument'],
  ArrayPattern: ['elements'],
  ObjectPattern: ['properties'],
  Property: ['value'],
  TSParameterProperty: ['parameter'],
};

function patterns(nodes: unknown[]): Named[] {
  return nodes.filter(isNode).flatMap((node): Named[] => {
    if (node.type === 'Identifier') return literalName(node);
    return (PATTERN_PARTS[node.type] ?? []).flatMap((key) => {
      const part = field(node, key);
      return patterns(Array.isArray(part) ? part : [part]);
    });
  });
}

function importName(node: AstNode): Named[] {
  if (CHOSEN_IMPORTS.has(node.type)) return literalName(field(node, 'local'));
  const local = field(node, 'local');
  const isRenamed = nameOf(local) !== nameOf(field(node, 'imported'));
  return node.type === 'ImportSpecifier' && isRenamed ? literalName(local) : [];
}

// The names a node declares: variables and parameters through their patterns, declarations by id, class and type members by key.
function declaredNames(node: AstNode): Named[] {
  if (node.type === 'VariableDeclarator') return patterns([field(node, 'id')]);
  if (FUNCTIONS.has(node.type)) {
    const params = field(node, 'params');
    return [...literalName(field(node, 'id')), ...patterns(Array.isArray(params) ? params : [])];
  }
  if (NAMED_BY_ID.has(node.type)) return literalName(field(node, 'id'));
  if (NAMED_BY_KEY.has(node.type)) return field(node, 'computed') === true ? [] : literalName(field(node, 'key'));
  if (node.type === 'CatchClause') return patterns([field(node, 'param')]);
  if (node.type === 'TSTypeParameter' || node.type === 'LabeledStatement') return literalName(field(node, node.type === 'TSTypeParameter' ? 'name' : 'label'));
  return importName(node);
}

export function englishNameFindings(source: ParsedSource): Finding[] {
  const findings: Finding[] = [];
  walk(source.program, (node) => {
    for (const { name, start } of declaredNames(node)) {
      if (NON_ASCII.test(name)) findings.push({ file: source.path, ...source.at(start), text: `${MESSAGE}: ${name}` });
    }
  });
  return findings;
}
