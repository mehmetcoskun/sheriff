import { UNDEFINED } from '#src/source/known-names';
import { field, isNode, nameOf, type AstNode } from '#src/source/walk';
import { declarationOf, packageImportOf, type CodeFile, type CodeIndex, type Located } from '#src/steps/i18n/code-index';
import { children, unwrapped } from '#src/steps/i18n/key-sources';
import { writtenDeclarations } from './written-bindings';

// A property written as `key: value`, not a getter or setter.
const INIT_KIND = 'init';

// R10.0: a value is the same in two places only when it is proven so: literals, lists and objects of them, arithmetic on them, and constants nothing writes to. A call, `new`, a function, a read of the run time (`process.env`, `window`, `import.meta`) or anything unknown inside makes the whole value unknown.
export const UNKNOWN = null;
export type Canonical = string | null;

const UNARY = new Set(['-', '+', '!', '~']);
// Globals that are fixed values, and the built-ins whose fixed members (`Math.PI`, `Number.MAX_SAFE_INTEGER`) may be read.
const GLOBAL_VALUES = new Set(['NaN', 'Infinity']);
const FIXED_OWNERS = new Set(['Math', 'Number']);
// Names that hold one object, not a value: a function or class declared once is that one object wherever it is used.
const SINGLE_OBJECTS = new Set(['FunctionDeclaration', 'ClassDeclaration', 'TSEnumDeclaration']);
// Constants are followed this many steps (`A = B`, `B = C`).
const MAX_DEPTH = 16;

type Context = { file: CodeFile; index: CodeIndex; depth: number };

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

// A constant nothing writes to stands for its value; a function, class or enum for its one declaration; a package import for its export; anything else, a global included, is unknown.
function reference(node: AstNode, context: Context): Canonical {
  const name = nameOf(node) ?? '';
  if (name === UNDEFINED) return UNDEFINED;
  const at = { node, file: context.file };
  const declaration = declarationOf(at, context.index);
  if (!declaration) return GLOBAL_VALUES.has(name) ? name : packageImportOf(at, context.index);
  if (SINGLE_OBJECTS.has(declaration.node.type)) return `@${declaration.file.source.path}:${String(declaration.node.start)}`;
  return constantValue(declaration, context);
}

function constantValue(declaration: Located, context: Context): Canonical {
  const id = field(declaration.node, 'id');
  const init = field(declaration.node, 'init');
  const isConstant = declaration.node.type === 'VariableDeclarator' && isNode(id) && id.type === 'Identifier' && isNode(init);
  if (!isConstant || context.depth >= MAX_DEPTH || writtenDeclarations(context.index).has(declaration.node)) return UNKNOWN;
  return canonical(init, { ...context, file: declaration.file, depth: context.depth + 1 });
}

function property(node: AstNode, context: Context): Canonical {
  if (node.type === 'SpreadElement') {
    const spread = canonical(field(node, 'argument'), context);
    return spread === UNKNOWN ? UNKNOWN : `...${spread}`;
  }
  if (field(node, 'method') === true || field(node, 'kind') !== INIT_KIND) return UNKNOWN;
  const key = field(node, 'key');
  const plainName = isNode(key) ? (nameOf(key) ?? literal(key)) : UNKNOWN;
  const name = field(node, 'computed') === true ? canonical(key, context) : plainName;
  const value = canonical(field(node, 'value'), context);
  return name === UNKNOWN || value === UNKNOWN ? UNKNOWN : `${name}:${value}`;
}

function member(node: AstNode, context: Context): Canonical {
  const object = field(node, 'object');
  const isComputed = field(node, 'computed') === true;
  const key = isComputed ? canonical(field(node, 'property'), context) : nameOf(field(node, 'property'));
  // `Math.PI`: a fixed member of a built-in; any other global (`process.env.X`, `window.location`) is read at run time.
  const isFixed =
    isNode(object) &&
    object.type === 'Identifier' &&
    FIXED_OWNERS.has(nameOf(object) ?? '') &&
    !declarationOf({ node: object, file: context.file }, context.index);
  const owner = isFixed ? nameOf(object) : canonical(object, context);
  return owner === UNKNOWN || owner === null || key === UNKNOWN || key === null ? UNKNOWN : `${owner}.${key}`;
}

function operation(node: AstNode, context: Context): Canonical {
  const parts = all([field(node, 'left'), field(node, 'right')], context);
  return parts === UNKNOWN ? UNKNOWN : `(${parts}:${String(field(node, 'operator'))})`;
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
  ObjectExpression: (node, context) => {
    const entries = children(node, 'properties').map((entry) => property(entry, context));
    return entries.includes(UNKNOWN) ? UNKNOWN : `{${entries.join(',')}}`;
  },
  Identifier: reference,
  MemberExpression: member,
  UnaryExpression: (node, context) => {
    const operator = String(field(node, 'operator'));
    const argument = canonical(field(node, 'argument'), context);
    return UNARY.has(operator) && argument !== UNKNOWN ? `${operator}${argument}` : UNKNOWN;
  },
  BinaryExpression: operation,
  LogicalExpression: operation,
  ConditionalExpression: (node, context) => {
    const parts = all([field(node, 'test'), field(node, 'consequent'), field(node, 'alternate')], context);
    return parts === UNKNOWN ? UNKNOWN : `(${parts}:?)`;
  },
};

function canonical(node: unknown, context: Context): Canonical {
  if (!isNode(node)) return UNKNOWN;
  const inner = unwrapped(node);
  const form = FORMS[inner.type];
  return form ? form(inner, context) : UNKNOWN;
}

// The value as the program sees it, not as it is typed: `1_000` and `1000`, `'a'` and `"a"`, `x as const` and `x` read alike; string content is kept; constants stand for their values.
export function canonicalValue(node: unknown, file: CodeFile, index: CodeIndex): Canonical {
  return canonical(node, { file, index, depth: 0 });
}
