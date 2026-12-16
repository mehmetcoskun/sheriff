import { UNDEFINED } from '#src/source/known-names';
import { field, isNode, nameOf, type AstNode } from '#src/source/walk';
import { declarationOf, type CodeFile, type CodeIndex, type Located } from '#src/steps/i18n/code-index';
import { children, unwrapped } from '#src/steps/i18n/key-sources';
import { writtenDeclarations } from './written-bindings';

// What a value written in code is when nothing at run time can change it; `NOT_STATIC` when some part depends on a parameter, a call or a branch.
export const NOT_STATIC = Symbol('not static');
type Static = string | number | boolean | null | undefined | Static[] | { [key: string]: Static };
type Result = Static | typeof NOT_STATIC;

const NEGATE = '-';
const LENGTH = 'length';
const INDEX = /^(0|[1-9]\d*)$/;

// Names are followed this many steps (`const A = B`, `ROOTS.customers`) before the value counts as unknown.
const MAX_STEPS = 32;

type Context = { file: CodeFile; index: CodeIndex; steps: number };

// A `const` or `let` that nothing writes to after its declaration stands for its initial value; any other binding is unknown (R10.0).
function initialValue(node: AstNode, file: CodeFile, index: CodeIndex): Located | null {
  const declaration = declarationOf({ node, file }, index);
  const id = declaration ? field(declaration.node, 'id') : null;
  const init = declaration ? field(declaration.node, 'init') : null;
  if (!declaration || writtenDeclarations(index).has(declaration.node)) return null;
  // A function declared by name stands for itself: `useFactory: createSettings`, `queryFn: fetchUsers`.
  if (declaration.node.type === 'FunctionDeclaration') return declaration;
  const isPlain = declaration.node.type === 'VariableDeclarator' && isNode(id) && id.type === 'Identifier' && isNode(init);
  return isPlain && isNode(init) ? { node: init, file: declaration.file } : null;
}

function identifierValue(node: AstNode, context: Context): Result {
  if (nameOf(node) === UNDEFINED) return undefined;
  const initial = initialValue(node, context.file, context.index);
  return initial ? evaluate(initial.node, { ...context, file: initial.file }) : NOT_STATIC;
}

// What an expression stands for through constants nothing writes to, parentheses and `as const`: `useQuery(options)` with `const options = { … }`, an imported setting.
export function resolvedExpression(node: unknown, file: CodeFile, index: CodeIndex): Located | null {
  let at: Located | null = isNode(node) ? { node: unwrapped(node), file } : null;
  for (let step = 0; at?.node.type === 'Identifier' && step <= MAX_STEPS; step += 1) {
    const initial = initialValue(at.node, at.file, index);
    at = initial ? { node: unwrapped(initial.node), file: initial.file } : null;
  }
  return at?.node.type === 'Identifier' ? null : at;
}

export function objectLiteralOf(node: unknown, file: CodeFile, index: CodeIndex): Located | null {
  const at = resolvedExpression(node, file, index);
  return at?.node.type === 'ObjectExpression' ? at : null;
}

// A property's key, computed ones included when static; null when it cannot be known.
export function propertyName(property: AstNode, file: CodeFile, index: CodeIndex): string | null {
  return keyName(property, { file, index, steps: 0 });
}

// `ROOTS.customers`, `LIST[0]`: a property of a static object or list.
function memberKey(node: AstNode, context: Context): string | null {
  return field(node, 'computed') === true ? stringOf(evaluate(field(node, 'property'), context)) : nameOf(field(node, 'property'));
}

// The entry a literal object or list holds under a key, found without reading its other entries; null when a spread stands in the way or it is not written there.
function picked(holder: Located, key: string, context: Context): Located | null {
  if (holder.node.type === 'ArrayExpression') {
    const elements = field(holder.node, 'elements');
    const element = Array.isArray(elements) && INDEX.test(key) ? elements[Number(key)] : null;
    const isPlain = Array.isArray(elements) && elements.every((item) => isNode(item) && item.type !== 'SpreadElement');
    return isPlain && isNode(element) ? { node: element, file: holder.file } : null;
  }
  if (holder.node.type !== 'ObjectExpression') return null;
  for (const property of children(holder.node, 'properties').toReversed()) {
    if (property.type === 'SpreadElement') return null;
    const name = keyName(property, { ...context, file: holder.file });
    const value = field(property, 'value');
    if (name === null) return null;
    if (name === key) return field(property, 'method') === true || !isNode(value) ? null : { node: value, file: holder.file };
  }
  return null;
}

// The literal an expression stands for, through constants and members: `keys.users` in `keys.users.list`.
function literalOf(node: unknown, context: Context): Located | null {
  if (!isNode(node)) return null;
  const inner = unwrapped(node);
  if (inner.type !== 'MemberExpression') return resolvedExpression(inner, context.file, context.index);
  const holder = literalOf(field(inner, 'object'), context);
  const key = memberKey(inner, context);
  const found = holder && key !== null ? picked(holder, key, context) : null;
  return found ? resolvedExpression(found.node, found.file, context.index) : null;
}

// `keys.list` reads only `list`: a sibling function (`detail: (id) => […]`) does not make the table unknown.
function memberValue(node: AstNode, context: Context): Result {
  const key = memberKey(node, context);
  if (key === null) return NOT_STATIC;
  const holder = literalOf(field(node, 'object'), context);
  const found = holder ? picked(holder, key, context) : null;
  if (found) return evaluate(found.node, { ...context, file: found.file });
  const object = evaluate(field(node, 'object'), context);
  return object === NOT_STATIC ? NOT_STATIC : propertyValue(object, key);
}

// A property of a static value as JavaScript reads it: a list's `length` and its numbered items, a string's `length`, an object's own keys; anything else (a method, a missing key) is not static.
function propertyValue(object: Static, key: string): Result {
  const isIndex = INDEX.test(key);
  if (Array.isArray(object)) {
    if (key === LENGTH) return object.length;
    return isIndex && Number(key) < object.length ? object[Number(key)] : NOT_STATIC;
  }
  if (typeof object === 'string') return key === LENGTH ? object.length : NOT_STATIC;
  if (typeof object !== 'object' || object === null) return NOT_STATIC;
  return Object.hasOwn(object, key) ? object[key] : NOT_STATIC;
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
function arrayValue(node: AstNode, context: Context): Result {
  const elements = children(node, 'elements');
  const written = field(node, 'elements');
  if (!Array.isArray(written) || written.length !== elements.length) return NOT_STATIC;
  const items: Static[] = [];
  for (const element of elements) {
    const isSpread = element.type === 'SpreadElement';
    const value = evaluate(isSpread ? field(element, 'argument') : element, context);
    if (value === NOT_STATIC || (isSpread && !Array.isArray(value))) return NOT_STATIC;
    if (Array.isArray(value) && isSpread) items.push(...value);
    else items.push(value);
  }
  return items;
}

// A property's name as JavaScript reads it: `a`, `'a'`, `1`, or a computed key that is itself static; null when it cannot be known.
function keyName(property: AstNode, context: Context): string | null {
  const key = field(property, 'key');
  if (field(property, 'computed') !== true) return isNode(key) ? (nameOf(key) ?? stringOf(literalValue(key))) : null;
  return stringOf(evaluate(key, context));
}

function stringOf(value: Result): string | null {
  return typeof value === 'string' || typeof value === 'number' ? String(value) : null;
}

// Entries in written order, a later one or a later spread overriding an earlier: `{ a: 1, ...{ a: 2 } }` is `{ a: 2 }`.
function objectValue(node: AstNode, context: Context): Result {
  const object: Record<string, Static> = {};
  for (const property of children(node, 'properties')) {
    if (property.type === 'SpreadElement') {
      const spread = evaluate(field(property, 'argument'), context);
      if (spread === NOT_STATIC || typeof spread !== 'object' || spread === null || Array.isArray(spread)) return NOT_STATIC;
      Object.assign(object, spread);
      continue;
    }
    const name = keyName(property, context);
    const value = field(property, 'method') === true ? NOT_STATIC : evaluate(field(property, 'value'), context);
    if (name === null || value === NOT_STATIC) return NOT_STATIC;
    object[name] = value;
  }
  return object;
}

function unaryValue(node: AstNode, context: Context): Result {
  const argument = evaluate(field(node, 'argument'), context);
  return field(node, 'operator') === NEGATE && typeof argument === 'number' ? -argument : NOT_STATIC;
}

const EVALUATORS: Record<string, (node: AstNode, context: Context) => Result> = {
  Literal: literalValue,
  TemplateLiteral: templateValue,
  ArrayExpression: arrayValue,
  ObjectExpression: objectValue,
  UnaryExpression: unaryValue,
  Identifier: identifierValue,
  MemberExpression: memberValue,
};

function evaluate(node: unknown, context: Context): Result {
  if (!isNode(node) || context.steps > MAX_STEPS) return NOT_STATIC;
  const inner = unwrapped(node);
  const evaluator = EVALUATORS[inner.type];
  return evaluator ? evaluator(inner, { ...context, steps: context.steps + 1 }) : NOT_STATIC;
}

// The value an expression has whatever runs: literals, lists and objects of them, and constants nothing writes to; `NOT_STATIC` otherwise.
export function staticValue(node: unknown, file: CodeFile, index: CodeIndex): Result {
  return evaluate(node, { file, index, steps: 0 });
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
