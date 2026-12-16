import { Visitor, type BindingPattern, type Class, type MemberExpression, type ParamPattern, type PropertyKey } from 'oxc-parser';
import type { ParsedSource } from '#src/source/parse-source';

export type Candidate = { name: string; start: number };

const BOOLEAN_NAME = /^(is|has|can)[A-Z]|^(IS|HAS|CAN)_|^_/;
const LOCAL_SOURCE = /^[.#/~]|^@\//;

// A shorthand key in a destructuring keeps the name its source type gave; only a name chosen here counts.
function chosenBindings(pattern: BindingPattern | ParamPattern | null): Candidate[] {
  if (!pattern) return [];
  if (pattern.type === 'Identifier') return [{ name: pattern.name, start: pattern.start }];
  if (pattern.type === 'AssignmentPattern') return chosenBindings(pattern.left);
  if (pattern.type === 'RestElement') return chosenBindings(pattern.argument);
  if (pattern.type === 'ArrayPattern') return pattern.elements.flatMap((element) => chosenBindings(element));
  if (pattern.type === 'TSParameterProperty') return chosenBindings(pattern.parameter);
  if (pattern.type !== 'ObjectPattern') return [];
  return pattern.properties.flatMap((property) => {
    if (property.type === 'RestElement') return chosenBindings(property);
    return property.shorthand ? [] : chosenBindings(property.value);
  });
}

function keyCandidate(key: PropertyKey, isComputed: boolean): Candidate[] {
  return !isComputed && key.type === 'Identifier' ? [{ name: key.name, start: key.start }] : [];
}

// A class that implements a library's type keeps the member names that type dictates.
function implementsExternal(node: Class, externals: Set<string>): boolean {
  return (node.implements ?? []).some((clause) => clause.expression.type === 'Identifier' && externals.has(clause.expression.name));
}

function externalNames(source: ParsedSource): Set<string> {
  const names = new Set<string>();
  for (const statement of source.program.body) {
    if (statement.type !== 'ImportDeclaration' || LOCAL_SOURCE.test(statement.source.value)) continue;
    for (const specifier of statement.specifiers) names.add(specifier.local.name);
  }
  return names;
}

// Every name the code chooses that the type checker may find boolean; names already shaped like a yes/no are left out.
export function booleanCandidates(source: ParsedSource): Candidate[] {
  const candidates: Candidate[] = [];
  const externals = externalNames(source);
  const skipped = new Set<number>();
  const params = (list: ParamPattern[]): number => candidates.push(...list.flatMap(chosenBindings));
  const members = (node: Class): void => {
    if (implementsExternal(node, externals)) node.body.body.forEach((member) => skipped.add(member.start));
  };
  new Visitor({
    VariableDeclarator: (node) => candidates.push(...chosenBindings(node.id)),
    FunctionDeclaration: (node) => params(node.params),
    FunctionExpression: (node) => params(node.params),
    ArrowFunctionExpression: (node) => params(node.params),
    ClassDeclaration: members,
    ClassExpression: members,
    PropertyDefinition(node) {
      if (!skipped.has(node.start)) candidates.push(...keyCandidate(node.key, node.computed));
    },
    TSPropertySignature: (node) => candidates.push(...keyCandidate(node.key, node.computed)),
  }).visit(source.program);
  return candidates.filter((candidate) => !BOOLEAN_NAME.test(candidate.name));
}

// Places a name is handed on under the same name: a JSX attribute or an object key, whose receiving property the checker can name.
export function forwardSites(source: ParsedSource, names: Set<string>): Candidate[] {
  const sites: Candidate[] = [];
  new Visitor({
    JSXAttribute(node) {
      if (node.name.type === 'JSXIdentifier' && names.has(node.name.name)) sites.push({ name: node.name.name, start: node.name.start });
    },
    Property(node) {
      if (!node.computed && node.key.type === 'Identifier' && names.has(node.key.name)) sites.push({ name: node.key.name, start: node.key.start });
    },
  }).visit(source.program);
  return sites;
}

// Shorthand keys of a destructuring: the checker can tell which declared property each one reads.
export function destructuredKeys(source: ParsedSource): Candidate[] {
  const keys: Candidate[] = [];
  new Visitor({
    ObjectPattern(node) {
      for (const property of node.properties) {
        if (property.type !== 'RestElement' && property.shorthand && property.key.type === 'Identifier')
          keys.push({ name: property.key.name, start: property.key.start });
      }
    },
  }).visit(source.program);
  return keys;
}

function sameNameMember(value: MemberExpression, name: string): Candidate[] {
  if (value.computed || value.property.type !== 'Identifier' || value.property.name !== name) return [];
  return [{ name, start: value.property.start }];
}

// `useSSL: config.useSSL` hands on a property under its own name: the checker can tell where that property was declared.
export function forwardedMembers(source: ParsedSource): Candidate[] {
  const members: Candidate[] = [];
  new Visitor({
    JSXAttribute(node) {
      const expression = node.value?.type === 'JSXExpressionContainer' ? node.value.expression : null;
      if (node.name.type === 'JSXIdentifier' && expression?.type === 'MemberExpression') members.push(...sameNameMember(expression, node.name.name));
    },
    Property(node) {
      if (!node.computed && node.key.type === 'Identifier' && node.value.type === 'MemberExpression')
        members.push(...sameNameMember(node.value, node.key.name));
    },
  }).visit(source.program);
  return members;
}
