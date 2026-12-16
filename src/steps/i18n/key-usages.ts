import { TRANSLATE_FUNCTION } from '#src/source/known-names';
import type { ParsedSource } from '#src/source/parse-source';
import { field, isNode, nameOf, walk, type AstNode } from '#src/source/walk';
import { children, unwrapped, type FileFacts, type Located } from './key-sources';

// Named keys, run-time prefixes, counted keys, and the fields an unresolved t(item.labelKey) reads with the strings written there (use, never required).
export type KeyUsages = { used: Set<string>; dynamic: Set<string>; counted: Set<string>; fields: Set<string>; fieldValues: Set<string> };

const KEY_ATTRIBUTE = 'i18nKey';
const NAMESPACE_END = '.';
const COUNT = 'count';
const BRANCHES: Record<string, string[]> = { ConditionalExpression: ['consequent', 'alternate'], LogicalExpression: ['left', 'right'] };

type Keys = { exact: string[]; prefixes: string[] };

export function emptyUsages(): KeyUsages {
  return { used: new Set(), dynamic: new Set(), counted: new Set(), fields: new Set(), fieldValues: new Set() };
}

function templateKeys(node: AstNode): Keys {
  const [first] = children(node, 'quasis');
  const value: unknown = first ? field(first, 'value') : null;
  const cooked = typeof value === 'object' && value !== null && 'cooked' in value && typeof value.cooked === 'string' ? value.cooked : '';
  if (children(node, 'expressions').length === 0) return { exact: [cooked], prefixes: [] };
  return { exact: [], prefixes: cooked ? [cooked] : [] };
}

// The values a collection holds: an array's elements or an object's property values.
function members(node: AstNode): AstNode[] {
  return [...children(node, 'elements'), ...children(node, 'properties').flatMap((entry) => [field(entry, 'value')].filter(isNode))];
}

function property(node: AstNode, name: string): AstNode[] {
  return children(node, 'properties').flatMap((entry) => (nameOf(field(entry, 'key')) === name ? [field(entry, 'value')].filter(isNode) : []));
}

function memberValues(node: AstNode, at: Located, seen: Set<AstNode>): Located[] {
  const object = field(node, 'object');
  const holders = isNode(object) ? valuesOf({ node: object, facts: at.facts }, seen) : [];
  const name = field(node, 'computed') === true ? null : nameOf(field(node, 'property'));
  return holders.flatMap((holder) =>
    (name === null ? members(holder.node) : property(holder.node, name)).map((value) => ({ node: value, facts: holder.facts })),
  );
}

// What a name stands for: an element of the collection a callback walks, a same-file or imported constant, or the arguments a parameter receives.
function nameValues(node: AstNode, at: Located, seen: Set<AstNode>): Located[] {
  const name = nameOf(node) ?? '';
  const collection = at.facts.iterated.get(node.start);
  if (collection) {
    const holders = valuesOf({ node: collection, facts: at.facts }, seen);
    return holders.flatMap((holder) => members(holder.node).map((item) => ({ node: item, facts: holder.facts })));
  }
  const local = at.facts.constants.get(name);
  const constant = local ? { node: local, facts: at.facts } : at.facts.app.get(at.facts.imports.get(name) ?? '');
  if (constant) return valuesOf(constant, seen);
  return (at.facts.parameters.get(node.start) ?? []).flatMap((argument) => valuesOf({ node: argument, facts: at.facts }, seen));
}

function valuesOf(at: Located, seen: Set<AstNode>): Located[] {
  if (seen.has(at.node)) return [];
  const next = new Set([...seen, at.node]);
  const node = unwrapped(at.node);
  const branches = BRANCHES[node.type];
  if (branches) return branches.flatMap((key) => [field(node, key)].filter(isNode)).flatMap((part) => valuesOf({ node: part, facts: at.facts }, next));
  if (node.type === 'Identifier') return nameValues(node, at, next);
  if (node.type === 'MemberExpression') return memberValues(node, at, next);
  return [{ node, facts: at.facts }];
}

function merge(all: Keys[]): Keys {
  return { exact: all.flatMap((keys) => keys.exact), prefixes: all.flatMap((keys) => keys.prefixes) };
}

// Strings a value can be; a collection passed whole counts with every string it holds.
function keysOf(at: Located, seen: Set<AstNode>): Keys {
  return merge(
    valuesOf(at, seen).map(({ node, facts }): Keys => {
      const literal = field(node, 'value');
      if (node.type === 'Literal') return { exact: typeof literal === 'string' ? [literal] : [], prefixes: [] };
      if (node.type === 'TemplateLiteral') return templateKeys(node);
      return merge(members(node).map((member) => keysOf({ node: member, facts }, new Set([...seen, node]))));
    }),
  );
}

function calleeName(node: AstNode): string | null {
  const callee = field(node, 'callee');
  if (!isNode(callee)) return null;
  return callee.type === 'MemberExpression' ? nameOf(field(callee, 'property')) : nameOf(callee);
}

function hasCount(options: AstNode | undefined): boolean {
  const object = options ? unwrapped(options) : null;
  return object?.type === 'ObjectExpression' && children(object, 'properties').some((entry) => nameOf(field(entry, 'key')) === COUNT);
}

function record(keys: Keys, usages: KeyUsages, isCounted: boolean): void {
  for (const key of keys.exact) usages.used.add(key);
  for (const prefix of keys.prefixes) usages.dynamic.add(prefix);
  if (isCounted) for (const key of keys.exact) usages.counted.add(key);
}

function recordKey(key: AstNode, facts: FileFacts, usages: KeyUsages, isCounted: boolean): void {
  const keys = keysOf({ node: key, facts }, new Set());
  record(keys, usages, isCounted);
  const node = unwrapped(key);
  const name = node.type === 'MemberExpression' && field(node, 'computed') !== true ? nameOf(field(node, 'property')) : null;
  if (keys.exact.length === 0 && keys.prefixes.length === 0 && name !== null) usages.fields.add(name);
}

// String values written under the given property names anywhere in a file: what an unresolved `t(item.labelKey)` may read.
export function collectFieldKeys(source: ParsedSource, usages: KeyUsages): void {
  walk(source.program, (node) => {
    const value = field(node, 'value');
    if (node.type !== 'Property' || !usages.fields.has(nameOf(field(node, 'key')) ?? '') || !isNode(value)) return;
    const literal = field(unwrapped(value), 'value');
    if (typeof literal === 'string') usages.fieldValues.add(literal);
  });
}

// Only what reaches t() or an i18nKey counts; a string elsewhere is text, not a key. A template outside t() counts as a key prefix only when it ends a namespace.
export function collectKeyUsages(source: ParsedSource, facts: FileFacts, usages: KeyUsages): void {
  walk(source.program, (node, ancestors) => {
    if (node.type === 'CallExpression' && calleeName(node) === TRANSLATE_FUNCTION) {
      const [key, options] = children(node, 'arguments');
      if (key) recordKey(key, facts, usages, hasCount(options));
    }
    const value = field(node, 'value');
    if (node.type === 'JSXAttribute' && nameOf(field(node, 'name')) === KEY_ATTRIBUTE && isNode(value))
      record(keysOf({ node: value, facts }, new Set()), usages, false);
    const isInsideCall = ancestors.some((ancestor) => ancestor.type === 'CallExpression' && calleeName(ancestor) === TRANSLATE_FUNCTION);
    if (node.type === 'TemplateLiteral' && !isInsideCall) {
      for (const prefix of templateKeys(node).prefixes) if (prefix.endsWith(NAMESPACE_END)) usages.dynamic.add(prefix);
    }
  });
}
