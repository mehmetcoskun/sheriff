import { UNDEFINED } from '#src/source/known-names';
import { field, isNode, nameOf, type AstNode } from '#src/source/walk';
import type { CodeFile, CodeIndex, Located } from '#src/steps/i18n/code-index';
import { children, unwrapped, valuesOf } from '#src/steps/i18n/key-sources';

// What a value written in code is when nothing at run time can change it; `NOT_STATIC` when some part depends on a parameter, a call or a branch.
export const NOT_STATIC = Symbol('not static');
type Static = string | number | boolean | null | undefined | Static[] | { [key: string]: Static };
type Result = Static | typeof NOT_STATIC;

const NEGATE = '-';

// The one value an expression comes to through constants and `as const` tables; two branches or an open source leave it not static.
function only(node: AstNode, file: CodeFile, index: CodeIndex): Located | null {
  const values = valuesOf({ node, file }, { index, seen: new Set() });
  const [found] = values.found;
  return !values.isOpen && values.found.length === 1 && found ? { node: unwrapped(found.node), file: found.file } : null;
}

function literalValue(node: AstNode): Result {
  const value = field(node, 'value');
  const isPlain = typeof value === 'string' || typeof value === 'number' || typeof value === 'boolean' || value === null;
  return isPlain && field(node, 'regex') === undefined && field(node, 'bigint') === undefined ? value : NOT_STATIC;
}

function templateValue(node: AstNode): Result {
  const [quasi] = children(node, 'quasis');
  const value: unknown = quasi ? field(quasi, 'value') : null;
  const cooked = typeof value === 'object' && value !== null && 'cooked' in value ? value.cooked : null;
  return children(node, 'expressions').length === 0 && typeof cooked === 'string' ? cooked : NOT_STATIC;
}

// A hole (`[a, , b]`) is no value anyone writes in a key; a spread must itself be a static list.
function arrayValue(at: Located, index: CodeIndex): Result {
  const elements = children(at.node, 'elements');
  const written = field(at.node, 'elements');
  if (!Array.isArray(written) || written.length !== elements.length) return NOT_STATIC;
  const items: Static[] = [];
  for (const element of elements) {
    const isSpread = element.type === 'SpreadElement';
    const value = staticValue(isSpread ? field(element, 'argument') : element, at.file, index);
    if (value === NOT_STATIC || (isSpread && !Array.isArray(value))) return NOT_STATIC;
    if (Array.isArray(value) && isSpread) items.push(...value);
    else items.push(value);
  }
  return items;
}

function keyName(property: AstNode, file: CodeFile, index: CodeIndex): string | null {
  const key = field(property, 'key');
  if (field(property, 'computed') !== true) return isNode(key) ? (nameOf(key) ?? stringOf(literalValue(key))) : null;
  return stringOf(staticValue(key, file, index));
}

function stringOf(value: Result): string | null {
  return typeof value === 'string' || typeof value === 'number' ? String(value) : null;
}

// Entries in written order, a later one or a later spread overriding an earlier: `{ a: 1, ...{ a: 2 } }` is `{ a: 2 }`.
function objectValue(at: Located, index: CodeIndex): Result {
  const object: Record<string, Static> = {};
  for (const property of children(at.node, 'properties')) {
    if (property.type === 'SpreadElement') {
      const spread = staticValue(field(property, 'argument'), at.file, index);
      if (spread === NOT_STATIC || typeof spread !== 'object' || spread === null || Array.isArray(spread)) return NOT_STATIC;
      Object.assign(object, spread);
      continue;
    }
    const name = keyName(property, at.file, index);
    const value = field(property, 'method') === true ? NOT_STATIC : staticValue(field(property, 'value'), at.file, index);
    if (name === null || value === NOT_STATIC) return NOT_STATIC;
    object[name] = value;
  }
  return object;
}

function unaryValue(at: Located, index: CodeIndex): Result {
  const argument = staticValue(field(at.node, 'argument'), at.file, index);
  return field(at.node, 'operator') === NEGATE && typeof argument === 'number' ? -argument : NOT_STATIC;
}

export function staticValue(node: unknown, file: CodeFile, index: CodeIndex): Result {
  const at = isNode(node) ? only(node, file, index) : null;
  if (!at) return NOT_STATIC;
  switch (at.node.type) {
    case 'Literal':
      return literalValue(at.node);
    case 'TemplateLiteral':
      return templateValue(at.node);
    case 'ArrayExpression':
      return arrayValue(at, index);
    case 'ObjectExpression':
      return objectValue(at, index);
    case 'UnaryExpression':
      return unaryValue(at, index);
    case 'Identifier':
      return nameOf(at.node) === UNDEFINED ? undefined : NOT_STATIC;
    default:
      return NOT_STATIC;
  }
}

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

// TanStack Query's own hashKey: JSON with every plain object's keys sorted, so `{ a, b }` and `{ b, a }` are one key.
export function hashKey(value: Static): string {
  return JSON.stringify(value, (_key, inner: unknown) =>
    isPlainObject(inner)
      ? Object.fromEntries(
          Object.keys(inner)
            .sort()
            .map((name) => [name, inner[name]]),
        )
      : inner,
  );
}
