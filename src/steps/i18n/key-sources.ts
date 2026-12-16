import { FUNCTIONS, UNDEFINED } from '#src/source/known-names';
import { field, isNode, nameOf, type AstNode, type FieldName } from '#src/source/walk';
import { callersOf, declarationOf, isDeclaration, type CodeIndex, type Located } from './code-index';

// The values an expression can take, each where it is written; `isOpen` when some path could not be followed to its source.
export type Values = { found: Located[]; isOpen: boolean };
// What a walk carries: the app's code, the nodes on the path so a cycle ends, an optional bound on values visited, and optionally the written declarations, any of which on the way leaves the value open.
export type Flow = { index: CodeIndex; seen: Set<AstNode>; budget?: { left: number }; written?: Set<AstNode> };

const TRANSPARENT: Record<string, FieldName> = {
  ParenthesizedExpression: 'expression',
  TSAsExpression: 'expression',
  TSSatisfiesExpression: 'expression',
  TSNonNullExpression: 'expression',
  JSXExpressionContainer: 'expression',
  AwaitExpression: 'argument',
};
const BRANCHES: Record<string, FieldName[]> = { ConditionalExpression: ['consequent', 'alternate'], LogicalExpression: ['left', 'right'] };
const ITERATORS = new Set(['map', 'forEach', 'flatMap', 'filter', 'find', 'some', 'every']);
// List methods whose result holds entries of the list itself, and those that give back one of its entries.
const KEEPING = new Set(['filter', 'slice', 'toSorted', 'toReversed', 'sort', 'reverse', 'concat']);
const PICKING = new Set(['find', 'findLast', 'at']);
const MAP = 'map';
const FLAT_MAP = 'flatMap';
const CLOSED: Values = { found: [], isOpen: false };
const OPEN: Values = { found: [], isOpen: true };

export function unwrapped(node: AstNode): AstNode {
  const key = TRANSPARENT[node.type];
  const inner = key === undefined ? null : field(node, key);
  return isNode(inner) ? unwrapped(inner) : node;
}

export function children(node: AstNode, key: FieldName): AstNode[] {
  const value = field(node, key);
  return Array.isArray(value) ? value.filter(isNode) : [];
}

function joined(all: Values[]): Values {
  return { found: all.flatMap((values) => values.found), isOpen: all.some((values) => values.isOpen) };
}

const step = (flow: Flow, node: AstNode): Flow => ({ ...flow, seen: new Set([...flow.seen, node]) });

function entryValues(entries: AstNode[]): AstNode[] {
  return entries.flatMap((entry) => [entry.type === 'SpreadElement' ? entry : field(entry, 'value')].filter(isNode));
}

// The entries of a holder: an array's elements, an object's values, a JSX element's attributes; spreads are opened.
export function elementsOf(holder: Located, flow: Flow): Values {
  const { node, file, items } = holder;
  if (items) return items;
  const parts = [...children(node, 'elements'), ...entryValues(children(node, 'properties')), ...entryValues(children(node, 'attributes'))];
  return joined(
    parts.map((part) => {
      const argument = part.type === 'SpreadElement' || part.type === 'JSXSpreadAttribute' ? field(part, 'argument') : null;
      if (!isNode(argument)) return valuesOf({ node: part, file }, flow);
      return joined(valuesOf({ node: argument, file }, flow).found.map((inner) => elementsOf(inner, flow)));
    }),
  );
}

// The entries that may set a name, last first as JavaScript applies them: `{ count: 2, ...{ count: '2' } }` ends with `'2'`.
function namedEntries(node: AstNode): AstNode[] {
  return [...children(node, 'properties'), ...children(node, 'attributes')].toReversed();
}

// One named entry of a holder: an object's property, a JSX attribute, an array's numbered element; a later entry or spread overrides an earlier one.
export function entryOf(holder: Located, name: string, outer: Flow): Values {
  const { node, file } = holder;
  // A holder that spreads what flows back into it (`return { ...state, … }` in a reducer) is read once per path.
  if (outer.seen.has(node)) return CLOSED;
  if (holder.items) return holder.items;
  const flow = step(outer, node);
  const element = node.type === 'ArrayExpression' ? children(node, 'elements')[Number(name)] : undefined;
  if (element) return valuesOf({ node: element, file }, flow);
  let later: Values = CLOSED;
  for (const entry of namedEntries(node)) {
    const value = field(entry, 'value');
    if (!entry.type.includes('Spread')) {
      if (nameOf(field(entry, 'key') ?? field(entry, 'name')) === name && isNode(value)) return joined([later, valuesOf({ node: value, file }, flow)]);
      continue;
    }
    // A spread may hold the name without showing it: `<Group {...props} />`; one that surely sets it hides every earlier entry.
    const argument = field(entry, 'argument');
    const spread = isNode(argument) ? valuesOf({ node: argument, file }, flow) : OPEN;
    const inner = spread.found.map((found) => entryOf(found, name, flow));
    const isSure = !spread.isOpen && inner.length > 0 && inner.every((values) => values.found.length > 0 && !values.isOpen);
    later = joined([later, { found: [], isOpen: spread.isOpen }, ...inner]);
    if (isSure) return later;
  }
  return later;
}

function staticName(member: AstNode): string | null {
  const property = field(member, 'property');
  if (!isNode(property)) return null;
  if (field(member, 'computed') !== true) return nameOf(property);
  const literal = field(property, 'value');
  return property.type === 'Literal' && (typeof literal === 'string' || typeof literal === 'number') ? String(literal) : null;
}

// `labels.a`, `labels['a']` and `list[0]` read one entry; any other index may read every entry.
function memberValues(at: Located, flow: Flow): Values {
  const object = field(at.node, 'object');
  if (!isNode(object)) return OPEN;
  const name = staticName(at.node);
  const holders = valuesOf({ node: object, file: at.file }, flow);
  const parts = holders.found.map((holder) => (name === null ? elementsOf(holder, flow) : entryOf(holder, name, flow)));
  return joined([{ found: [], isOpen: holders.isOpen }, ...parts]);
}

// `({ item })` and `({ item: entry })` bind a name to one key of the object passed in.
function bindsByKey(param: AstNode, name: string): string | null {
  const pattern = param.type === 'AssignmentPattern' ? field(param, 'left') : param;
  if (!isNode(pattern) || pattern.type !== 'ObjectPattern') return null;
  const entry = children(pattern, 'properties').find((property) => nameOf(field(property, 'value')) === name);
  return entry ? nameOf(field(entry, 'key')) : null;
}

function paramName(param: AstNode): string | null {
  return nameOf(param.type === 'AssignmentPattern' ? field(param, 'left') : param);
}

// `({ isOpen, ...props })`: the rest stands for the object passed in, less the keys named before it.
function isRestOf(pattern: AstNode, name: string): boolean {
  return (
    pattern.type === 'ObjectPattern' &&
    children(pattern, 'properties').some((entry) => entry.type === 'RestElement' && nameOf(field(entry, 'argument')) === name)
  );
}

function callerArguments(fn: Located, position: number, flow: Flow): Values {
  const callers = callersOf(fn.node, flow.index);
  if (callers.length === 0) return OPEN;
  return joined(
    callers.map((caller) => {
      // A JSX element hands its attributes over as the first parameter.
      if (caller.node.type === 'JSXOpeningElement') return position === 0 ? { found: [caller], isOpen: false } : OPEN;
      const argument = children(caller.node, 'arguments')[position];
      return argument ? valuesOf({ node: argument, file: caller.file }, flow) : CLOSED;
    }),
  );
}

// The collection a callback walks (`ITEMS.map((item) => …)`), or null when the function is not such a callback.
function iteratedCollection(fn: Located): AstNode | null {
  const parent = fn.file.parents.get(fn.node);
  const callee = parent?.type === 'CallExpression' ? field(parent, 'callee') : null;
  if (!isNode(callee) || callee.type !== 'MemberExpression' || !ITERATORS.has(nameOf(field(callee, 'property')) ?? '')) return null;
  const object = field(callee, 'object');
  return isNode(object) ? object : null;
}

// Where a parameter's value comes from: the collection a callback walks, or what every caller of the function passes.
function parameterValues(fn: Located, name: string, flow: Flow): Values {
  const params = children(fn.node, 'params');
  const position = params.findIndex((param) => paramName(param) === name || bindsByKey(param, name) !== null || isRestOf(param, name));
  const param = params[position];
  if (!param) return OPEN;
  const collection = position === 0 ? iteratedCollection(fn) : null;
  const sources = collection
    ? joined(valuesOf({ node: collection, file: fn.file }, flow).found.map((holder) => elementsOf(holder, flow)))
    : callerArguments(fn, position, flow);
  const key = bindsByKey(param, name);
  if (key === null) return sources;
  return joined([{ found: [], isOpen: sources.isOpen }, ...sources.found.map((holder) => entryOf(holder, key, flow))]);
}

function declaredValues(declaration: Located, name: string, flow: Flow): Values {
  const { node, file } = declaration;
  if (!isDeclaration(node)) return valuesOf(declaration, flow);
  if (FUNCTIONS.has(node.type)) return parameterValues(declaration, name, flow);
  const init = node.type === 'VariableDeclarator' ? field(node, 'init') : null;
  const id = field(node, 'id');
  if (!isNode(init) || !isNode(id)) return OPEN;
  if (id.type === 'Identifier' || isRestOf(id, name)) return valuesOf({ node: init, file }, flow);
  const key = bindsByKey(id, name);
  if (key === null) return OPEN;
  const holders = valuesOf({ node: init, file }, flow);
  return joined([{ found: [], isOpen: holders.isOpen }, ...holders.found.map((holder) => entryOf(holder, key, flow))]);
}

function collectReturns(node: AstNode, returns: AstNode[]): void {
  for (const value of Object.values(node)) {
    const nested: unknown[] = Array.isArray(value) ? value : [value];
    for (const child of nested.filter(isNode)) {
      if (FUNCTIONS.has(child.type)) continue;
      const argument = child.type === 'ReturnStatement' ? field(child, 'argument') : null;
      if (isNode(argument)) returns.push(argument);
      collectReturns(child, returns);
    }
  }
}

function functionReturns(fn: Located, flow: Flow): Values {
  const body = field(fn.node, 'body');
  if (isNode(body) && body.type !== 'BlockStatement') return valuesOf({ node: body, file: fn.file }, flow);
  const returns: AstNode[] = [];
  if (isNode(body)) collectReturns(body, returns);
  return joined(returns.map((value) => valuesOf({ node: value, file: fn.file }, flow)));
}

const isList = (found: Located): boolean => found.items !== undefined || found.node.type === 'ArrayExpression';

// `list.filter(…)` keeps the entries of the list, `list.map(fn)` makes a list of what fn returns, `list.flatMap(fn)` flattens it.
function listCall(at: Located, method: string, list: AstNode, flow: Flow): Values {
  const holders = valuesOf({ node: list, file: at.file }, flow);
  if (KEEPING.has(method)) return holders;
  if (PICKING.has(method)) return joined([{ found: [], isOpen: holders.isOpen }, ...holders.found.map((holder) => elementsOf(holder, flow))]);
  const [callback] = children(at.node, 'arguments');
  if (!callback || !FUNCTIONS.has(callback.type) || (method !== MAP && method !== FLAT_MAP)) return OPEN;
  const returned = functionReturns({ node: callback, file: at.file }, flow);
  const items =
    method === MAP ? returned : joined(returned.found.map((found) => (isList(found) ? elementsOf(found, flow) : { found: [found], isOpen: false })));
  return { found: [{ node: at.node, file: at.file, items: joined([items, { found: [], isOpen: returned.isOpen }]) }], isOpen: false };
}

// What a call gives back: the returned values of the function it reaches, or what a list method makes of its list.
function returnedValues(at: Located, flow: Flow): Values {
  const callee = field(at.node, 'callee');
  if (!isNode(callee)) return OPEN;
  const object = callee.type === 'MemberExpression' ? field(callee, 'object') : null;
  if (isNode(object)) return listCall(at, nameOf(field(callee, 'property')) ?? '', object, flow);
  const declaration = callee.type === 'Identifier' ? declarationOf({ node: callee, file: at.file }, flow.index) : null;
  const fn = declaration?.node.type === 'VariableDeclarator' ? field(declaration.node, 'init') : declaration?.node;
  if (!declaration || !isNode(fn) || !FUNCTIONS.has(fn.type)) return OPEN;
  return functionReturns({ node: fn, file: declaration.file }, flow);
}

// Every value an expression can stand for, followed through names, members, branches, parameters and calls.
export function valuesOf(at: Located, flow: Flow): Values {
  if (flow.seen.has(at.node)) return CLOSED;
  if (flow.budget) {
    if (flow.budget.left <= 0) return OPEN;
    flow.budget.left -= 1;
  }
  const next = step(flow, at.node);
  const node = unwrapped(at.node);
  const branches = BRANCHES[node.type];
  if (branches) return joined(branches.flatMap((key) => [field(node, key)].filter(isNode)).map((part) => valuesOf({ node: part, file: at.file }, next)));
  if (node.type === 'Identifier') {
    const declaration = declarationOf({ node, file: at.file }, flow.index);
    if (declaration && flow.written?.has(declaration.node)) return OPEN;
    if (declaration) return declaredValues(declaration, nameOf(node) ?? '', next);
    // The global `undefined` is a value of its own, not one that cannot be followed.
    return nameOf(node) === UNDEFINED ? { found: [{ node, file: at.file }], isOpen: false } : OPEN;
  }
  if (node.type === 'MemberExpression') return memberValues({ node, file: at.file }, next);
  if (node.type === 'CallExpression') return returnedValues({ node, file: at.file }, next);
  return { found: [{ node, file: at.file }], isOpen: false };
}
