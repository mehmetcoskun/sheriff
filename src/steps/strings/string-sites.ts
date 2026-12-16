import { GRANDPARENT, REQUIRE, TRANSLATE_FUNCTION } from '#src/source/known-names';
import type { ParsedSource } from '#src/source/parse-source';
import { field, isNode, nameOf, walk, type AstNode } from '#src/source/walk';
import { isInNamedValue, namedConstantRanges } from '#src/steps/structure/magic-numbers';

// `compare`: `a === 'x'`, judged by the type of `a`; `case`: `case 'x':`, judged by the switch's subject; otherwise the type the position expects.
type StringContext = 'compare' | 'case' | 'value';
export type StringSite = { value: string; start: number; end: number; line: number; context: StringContext };

// KK 45 speaks of text: three or more characters with at least one letter; `-`, `px` and `01` are no repeated wording.
const MIN_LENGTH = 3;
const LETTER = /\p{L}/u;
const EQUALITY = new Set(['===', '!==', '==', '!=']);
const MODULE_HOLDERS = new Set(['ImportDeclaration', 'ExportNamedDeclaration', 'ExportAllDeclaration', 'ImportExpression', 'TSExternalModuleReference']);
const KEY_HOLDERS = new Set(['Property', 'PropertyDefinition', 'MethodDefinition', 'AccessorProperty']);
// TypeScript nodes that hold a value: a cast, a namespace's body, a parameter property's default. Every other TS node is a type, an enum or a declaration's name.
const VALUE_TS = new Set([
  'TSAsExpression',
  'TSSatisfiesExpression',
  'TSNonNullExpression',
  'TSTypeAssertion',
  'TSInstantiationExpression',
  'TSExportAssignment',
  'TSParameterProperty',
  'TSModuleDeclaration',
  'TSModuleBlock',
]);
const TRANSLATION_CALLS = new Set([TRANSLATE_FUNCTION, 'useTranslation', 'useT', 'getFixedT', 'withTranslation']);
const TRANSLATION_ATTRIBUTES = new Set(['i18nKey', 'ns']);
const JSX_PARENTS = new Set(['JSXElement', 'JSXFragment']);
// A token without spaces in a decorator names something in the framework's schema: an argument, a column, a relation, a route, often a member of a class in another file (R10.0).
const SCHEMA_NAME = /^\S+$/;
// KK 44, not KK 45: a repeated look becomes a named component, so class lists, inline styles and SVG paint are not texts to name.
const STYLE_ATTRIBUTE = /^(className|class|style|fill|stroke)$|(ClassName|Style)$/;
const CLASS_CALLS = new Set(['cn', 'clsx', 'classNames', 'classnames', 'twMerge', 'twJoin', 'cva', 'tv']);

// `@Args('input')`, `@Index(['organizationId'])`, `@JoinColumn({ name: 'user_id' })`, `@Get(':id')`: names, not repeated wording; a description with spaces still counts.
function isSchemaName(value: string, ancestors: AstNode[]): boolean {
  return SCHEMA_NAME.test(value) && ancestors.some((ancestor) => ancestor.type === 'Decorator');
}

function calleeName(call: AstNode): string {
  const callee = field(call, 'callee');
  if (!isNode(callee)) return '';
  if (callee.type === 'Identifier') return nameOf(callee) ?? '';
  return callee.type === 'MemberExpression' && field(callee, 'computed') !== true ? (nameOf(field(callee, 'property')) ?? '') : '';
}

// Where a module is named: import and export sources, `import()`, `require()` and `declare module '…'`.
function isModuleName(node: AstNode, holder: AstNode): boolean {
  if (MODULE_HOLDERS.has(holder.type)) return true;
  if (holder.type === 'TSModuleDeclaration') return field(holder, 'id') === node;
  const args = field(holder, 'arguments');
  return holder.type === 'CallExpression' && calleeName(holder) === REQUIRE && Array.isArray(args) && args[0] === node;
}

// A key names a member; `obj['key']` reads one and `'key' in obj` asks for one; the name is the member's, not repeated wording.
function isKey(node: AstNode, holder: AstNode): boolean {
  if (KEY_HOLDERS.has(holder.type)) return field(holder, 'key') === node;
  if (holder.type === 'BinaryExpression' && field(holder, 'operator') === 'in') return field(holder, 'left') === node;
  return holder.type === 'MemberExpression' && field(holder, 'property') === node;
}

// Translation keys and namespaces belong to the i18n check; text shown between JSX tags is the translations' business too.
function isTranslation(node: AstNode, ancestors: AstNode[]): boolean {
  const holder = ancestors.at(-1);
  if (holder?.type === 'JSXAttribute') return TRANSLATION_ATTRIBUTES.has(nameOf(field(holder, 'name')) ?? '');
  if (holder?.type === 'JSXExpressionContainer') return JSX_PARENTS.has(ancestors.at(GRANDPARENT)?.type ?? '');
  return ancestors.some((ancestor) => ancestor.type === 'CallExpression' && TRANSLATION_CALLS.has(calleeName(ancestor)) && ancestor.start < node.start);
}

function isStyling(ancestors: AstNode[]): boolean {
  return ancestors.some(
    (ancestor) =>
      (ancestor.type === 'JSXAttribute' && STYLE_ATTRIBUTE.test(nameOf(field(ancestor, 'name')) ?? '')) ||
      (ancestor.type === 'CallExpression' && CLASS_CALLS.has(calleeName(ancestor))),
  );
}

function isExempt(node: AstNode, ancestors: AstNode[]): boolean {
  const holder = ancestors.at(-1);
  if (!holder) return true;
  if (holder.type === 'ExpressionStatement' && field(holder, 'directive') !== undefined && field(holder, 'directive') !== null) return true;
  if (ancestors.some((ancestor) => ancestor.type.startsWith('TS') && !VALUE_TS.has(ancestor.type))) return true;
  const value = field(node, 'value');
  const isDecorated = typeof value === 'string' && isSchemaName(value, ancestors);
  return isModuleName(node, holder) || isKey(node, holder) || isTranslation(node, ancestors) || isDecorated || isStyling(ancestors);
}

function contextOf(node: AstNode, holder: AstNode | undefined): StringContext {
  if (holder?.type === 'BinaryExpression' && EQUALITY.has(String(field(holder, 'operator')))) return 'compare';
  return holder?.type === 'SwitchCase' && field(holder, 'test') === node ? 'case' : 'value';
}

// R11.6: every string written where a value goes, apart from what names a module, a member, a type or a translation, and apart from an UPPER_SNAKE constant's own value.
export function stringSites(source: ParsedSource): StringSite[] {
  const named = namedConstantRanges(source.program.body);
  const sites: StringSite[] = [];
  walk(source.program, (node, ancestors) => {
    const value = field(node, 'value');
    if (node.type !== 'Literal' || typeof value !== 'string' || value.length < MIN_LENGTH || !LETTER.test(value)) return;
    if (isInNamedValue(node, ancestors, named) || isExempt(node, ancestors)) return;
    sites.push({ value, start: node.start, end: node.end, line: source.at(node.start).line, context: contextOf(node, ancestors.at(-1)) });
  });
  return sites;
}
