import { FUNCTIONS } from '#src/source/known-names';
import { hasForeignLetter } from '#src/source/letters';
import type { ParsedSource } from '#src/source/parse-source';
import { field, isNode, nameOf, walk, type AstNode, type FieldName } from '#src/source/walk';
import type { Finding } from '#src/types';

const MESSAGE = 'ad İngilizce olmalı (ASCII dışı harf)';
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
// Function types and signatures whose parameter names the author chose too: `(öğe: string) => void`, `declare function run(öğe)`, `run(şey: number): void`.
const SIGNATURES = new Set([
  'TSFunctionType',
  'TSConstructorType',
  'TSDeclareFunction',
  'TSMethodSignature',
  'TSCallSignatureDeclaration',
  'TSConstructSignatureDeclaration',
]);
// A library's import keeps its own name; only a name the author chose counts.
const CHOSEN_IMPORTS = new Set(['ImportDefaultSpecifier', 'ImportNamespaceSpecifier']);

type Named = { name: string; start: number };
// Nodes that hold their name in a field of its own; a named tuple member (`[ürün: string]`) is a name too.
const NAME_FIELDS: Record<string, FieldName> = { TSTypeParameter: 'name', LabeledStatement: 'label', TSNamedTupleMember: 'label' };

// A name as written: an identifier, a string, or a template with no `${…}` (`[`şifre`]() {}`).
function literalName(node: unknown): Named[] {
  if (!isNode(node)) return [];
  if (node.type === 'TemplateLiteral') return templateNamed(node);
  const name = node.type === 'Literal' ? field(node, 'value') : nameOf(node);
  return typeof name === 'string' ? [{ name, start: node.start }] : [];
}

function templateNamed(node: AstNode): Named[] {
  const name = templateText(node);
  return name === null ? [] : [{ name, start: node.start }];
}

function templateText(node: AstNode): string | null {
  const quasis = field(node, 'quasis');
  const expressions = field(node, 'expressions');
  const [quasi] = Array.isArray(quasis) ? quasis : [];
  const value: unknown = isNode(quasi) ? field(quasi, 'value') : null;
  const cooked: unknown = typeof value === 'object' && value !== null && 'cooked' in value ? value.cooked : null;
  return Array.isArray(expressions) && expressions.length === 0 && typeof cooked === 'string' ? cooked : null;
}

// Where a pattern goes on to bind names: a default's target, a rest's argument, every element and property value.
const PATTERN_PARTS: Record<string, FieldName[]> = {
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

// A member's name: its key, or a computed key written as a fixed string (`['ödeme']() {}`).
function keyName(node: AstNode): Named[] {
  const key = field(node, 'key');
  if (field(node, 'computed') !== true) return literalName(key);
  return isNode(key) && (key.type === 'Literal' || key.type === 'TemplateLiteral') ? literalName(key) : [];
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
  if (SIGNATURES.has(node.type)) {
    const params = field(node, 'params');
    return [...literalName(field(node, 'id')), ...keyName(node), ...patterns(Array.isArray(params) ? params : [])];
  }
  if (NAMED_BY_ID.has(node.type)) return literalName(field(node, 'id'));
  if (NAMED_BY_KEY.has(node.type)) return keyName(node);
  if (node.type === 'CatchClause') return patterns([field(node, 'param')]);
  const nameField = NAME_FIELDS[node.type];
  if (nameField !== undefined) return literalName(field(node, nameField));
  return importName(node);
}

export function englishNameFindings(source: ParsedSource): Finding[] {
  const findings: Finding[] = [];
  walk(source.program, (node) => {
    for (const { name, start } of declaredNames(node)) {
      if (hasForeignLetter(name)) findings.push({ file: source.path, ...source.at(start), text: `${MESSAGE}: ${name}` });
    }
  });
  return findings;
}
