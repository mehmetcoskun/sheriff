import { Visitor, type Argument, type Expression, type TemplateLiteral } from 'oxc-parser';
import { TRANSLATE_FUNCTION } from '#src/source/known-names';
import type { ParsedSource } from '#src/source/parse-source';

export type KeyUsages = { used: Set<string>; dynamic: Set<string>; literals: Set<string> };

const KEY_ATTRIBUTE = 'i18nKey';
const NAMESPACE_END = '.';

export function emptyUsages(): KeyUsages {
  return { used: new Set(), dynamic: new Set(), literals: new Set() };
}

function calleeName(callee: Expression): string {
  if (callee.type === 'Identifier') return callee.name;
  if (callee.type === 'MemberExpression' && callee.property.type === 'Identifier') return callee.property.name;
  return '';
}

function templatePrefix(node: TemplateLiteral): string {
  return node.quasis[0]?.value.cooked ?? '';
}

function recordKeyArgument(argument: Argument | undefined, usages: KeyUsages): void {
  if (!argument) return;
  if (argument.type === 'Literal' && typeof argument.value === 'string') usages.used.add(argument.value);
  if (argument.type !== 'TemplateLiteral') return;
  const prefix = templatePrefix(argument);
  if (argument.expressions.length === 0) usages.used.add(prefix);
  else if (prefix) usages.dynamic.add(prefix);
}

function recordTemplate(node: TemplateLiteral, usages: KeyUsages): void {
  const prefix = templatePrefix(node);
  if (node.expressions.length === 0) usages.literals.add(prefix);
  // Outside t() only a namespace such as `status.${value}` is a key prefix; any other template is plain text.
  else if (prefix.endsWith(NAMESPACE_END)) usages.dynamic.add(prefix);
}

export function collectKeyUsages(source: ParsedSource, usages: KeyUsages): void {
  new Visitor({
    CallExpression(node) {
      if (calleeName(node.callee) === TRANSLATE_FUNCTION) recordKeyArgument(node.arguments[0], usages);
    },
    Literal(node) {
      if (typeof node.value === 'string') usages.literals.add(node.value);
    },
    TemplateLiteral(node) {
      recordTemplate(node, usages);
    },
    JSXAttribute(node) {
      const isKeyAttribute = node.name.type === 'JSXIdentifier' && node.name.name === KEY_ATTRIBUTE;
      if (isKeyAttribute && node.value?.type === 'Literal' && typeof node.value.value === 'string') usages.used.add(node.value.value);
    },
  }).visit(source.program);
}
