import { UNDEFINED } from '#src/source/known-names';
import { field, isNode, nameOf, type AstNode } from '#src/source/walk';
import { declarationOf, packageImportOf, type CodeFile, type CodeIndex, type Located } from '#src/steps/i18n/code-index';
import { children, unwrapped } from '#src/steps/i18n/key-sources';
import { writtenDeclarations } from './written-bindings';

// R10.0: a value that cannot be proven the same, such as a call to a global (`Date.now()`), is unknown and gets no verdict.
export const UNKNOWN = null;
export type Canonical = string | null;

const OPERATORS = new Set(['-', '+', '!', '~']);
const GLOBAL = 'global:';
// Built-ins that give the same value for the same input; `Date`, `Symbol` and `Math.random` do not.
const PURE_GLOBALS = new Set(['Set', 'Map', 'Array', 'Object', 'String', 'Number', 'Boolean', 'RegExp', 'JSON', 'Math']);
const RANDOM = 'random';
// Fields that say where a node is written, not what it is.
const POSITIONS = new Set(['type', 'start', 'end', 'range', 'loc']);

// `root` is the value being read: a name declared inside it (an arrow's parameter) is numbered in the order it is met, so `(a) => a` and `(b) => b` read alike.
type Context = { file: CodeFile; index: CodeIndex; root: AstNode; locals: Map<number, number>; depth: number };

// Constants are followed this many steps (`A = B`, `B = C`) before a name stands for its declaration instead.
const MAX_DEPTH = 16;

function literal(node: AstNode): Canonical {
  const regex = field(node, 'regex');
  if (typeof regex === 'object' && regex !== null) return `regex:${JSON.stringify(regex)}`;
  const bigint = field(node, 'bigint');
  if (typeof bigint === 'string') return `bigint:${bigint}`;
  return JSON.stringify(field(node, 'value'));
}

function all(nodes: unknown[], context: Context): Canonical {
  const parts = nodes.map((node) => canonical(node, context));
  return parts.includes(UNKNOWN) ? UNKNOWN : parts.join(',');
}

function isInside(node: AstNode, root: AstNode): boolean {
  return node.start >= root.start && node.end <= root.end;
}

// A name stands for its declaration: two files' own `base` are two values, one shared import of `base` is one.
function reference(node: AstNode, context: Context): Canonical {
  const name = nameOf(node) ?? '';
  if (name === UNDEFINED) return UNDEFINED;
  const declaration = declarationOf({ node, file: context.file }, context.index);
  if (!declaration) return `${packageImportOf({ node, file: context.file }, context.index) ?? GLOBAL + name}`;
  const start = declaration.node.start;
  const isOwn = declaration.file === context.file && isInside(declaration.node, context.root);
  if (!isOwn) return constantValue(declaration, context) ?? `@${declaration.file.source.path}:${String(start)}`;
  if (!context.locals.has(start)) context.locals.set(start, context.locals.size);
  return `local:${String(context.locals.get(start))}`;
}

// A constant nothing writes to stands for its value: `SECONDS * SECOND_MS` is 30 000 in one file and 15 000 in another when their `SECONDS` differ.
function constantValue(declaration: Located, context: Context): Canonical {
  const id = field(declaration.node, 'id');
  const init = field(declaration.node, 'init');
  const isConstant = declaration.node.type === 'VariableDeclarator' && isNode(id) && id.type === 'Identifier' && isNode(init);
  if (!isConstant || !isNode(init) || context.depth >= MAX_DEPTH || writtenDeclarations(context.index).has(declaration.node)) return UNKNOWN;
  return canonical(init, { file: declaration.file, index: context.index, root: init, locals: new Map(), depth: context.depth + 1 });
}

function property(node: AstNode, context: Context): Canonical {
  if (node.type === 'SpreadElement') return `...${canonical(field(node, 'argument'), context) ?? ''}`;
  const key = field(node, 'key');
  const isComputed = field(node, 'computed') === true;
  const plainName = isNode(key) ? (nameOf(key) ?? literal(key)) : UNKNOWN;
  const name = isComputed ? canonical(key, context) : plainName;
  const value = canonical(field(node, 'value'), context);
  return name === UNKNOWN || value === UNKNOWN ? UNKNOWN : `${String(field(node, 'kind'))}:${name}:${value}`;
}

function rootName(node: unknown): AstNode | null {
  if (!isNode(node)) return null;
  const inner = unwrapped(node);
  if (inner.type === 'Identifier') return inner;
  return inner.type === 'MemberExpression' || inner.type === 'CallExpression'
    ? rootName(field(inner, inner.type === 'CallExpression' ? 'callee' : 'object'))
    : null;
}

// A call gives the same value only when what it calls is the app's own: `COUNTRIES.map(…)` yes, `Date.now()` not.
function call(node: AstNode, context: Context): Canonical {
  const root = rootName(field(node, 'callee'));
  const callee = root ? reference(root, context) : UNKNOWN;
  const isImpure = callee?.startsWith(GLOBAL) === true && !PURE_GLOBALS.has(callee.slice(GLOBAL.length));
  const isRandom = memberName(field(node, 'callee')) === RANDOM;
  return callee === UNKNOWN || isImpure || isRandom ? UNKNOWN : structural(node, context);
}

function memberName(node: unknown): string | null {
  return isNode(node) && node.type === 'MemberExpression' ? nameOf(field(node, 'property')) : null;
}

// Any other expression, read field by field: the same code over the same declarations.
function structural(node: AstNode, context: Context): Canonical {
  const parts = Object.entries(node)
    .filter(([key]) => !POSITIONS.has(key))
    .map(([key, value]: [string, unknown]) => {
      if (isNode(value)) return `${key}=${canonical(value, context) ?? '\0'}`;
      if (Array.isArray(value)) return `${key}=[${all(value, context) ?? '\0'}]`;
      return `${key}=${JSON.stringify(value) ?? ''}`;
    });
  return parts.some((part) => part.includes('\0')) ? UNKNOWN : `${node.type}(${parts.join(';')})`;
}

const FORMS: Record<string, (node: AstNode, context: Context) => Canonical> = {
  Literal: (node) => literal(node),
  TemplateLiteral: (node, context) => {
    const quasis = children(node, 'quasis').map((quasi) => JSON.stringify(field(quasi, 'value')));
    const holes = all(children(node, 'expressions'), context);
    return holes === UNKNOWN ? UNKNOWN : `template:${quasis.join('|')}:${holes}`;
  },
  ArrayExpression: (node, context) => {
    const elements = field(node, 'elements');
    const items = children(node, 'elements');
    if (!Array.isArray(elements) || elements.length !== items.length) return UNKNOWN;
    const inner = all(items, context);
    return inner === UNKNOWN ? UNKNOWN : `[${inner}]`;
  },
  SpreadElement: property,
  Property: property,
  ObjectExpression: (node, context) => {
    const entries = children(node, 'properties').map((entry) => property(entry, context));
    return entries.includes(UNKNOWN) ? UNKNOWN : `{${entries.join(',')}}`;
  },
  Identifier: reference,
  MemberExpression: (node, context) => {
    const object = canonical(field(node, 'object'), context);
    const key = field(node, 'computed') === true ? canonical(field(node, 'property'), context) : nameOf(field(node, 'property'));
    return object === UNKNOWN || key === UNKNOWN ? UNKNOWN : `${object}.${key}`;
  },
  UnaryExpression: (node, context) => {
    const operator = String(field(node, 'operator'));
    const argument = canonical(field(node, 'argument'), context);
    return OPERATORS.has(operator) && argument !== UNKNOWN ? `${operator}${argument}` : UNKNOWN;
  },
  CallExpression: call,
  NewExpression: call,
};

function canonical(node: unknown, context: Context): Canonical {
  if (!isNode(node)) return node === null ? 'null' : UNKNOWN;
  const inner = unwrapped(node);
  const form = FORMS[inner.type];
  return form ? form(inner, context) : structural(inner, context);
}

// The value as the program sees it, not as it is typed: `1_000` and `1000`, `'a'` and `"a"`, `x as const` and `x` read alike; string content is kept; names stand for their declarations.
export function canonicalValue(node: unknown, file: CodeFile, index: CodeIndex): Canonical {
  return isNode(node) ? canonical(node, { file, index, root: node, locals: new Map(), depth: 0 }) : UNKNOWN;
}
