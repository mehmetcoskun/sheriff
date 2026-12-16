import { field, isNode, nameOf, walk, type AstNode } from '#src/source/walk';
import { declarationOf, type CodeFile, type CodeIndex } from '#src/steps/i18n/code-index';
import { children, unwrapped } from '#src/steps/i18n/key-sources';

// R10.0: a value something writes to after its declaration is not known from the declaration alone.
const MUTATING_METHODS = new Set(['push', 'pop', 'shift', 'unshift', 'splice', 'sort', 'reverse', 'fill', 'copyWithin', 'set', 'add', 'delete', 'clear']);
const MUTATING_HELPERS = new Set(['assign', 'defineProperty', 'defineProperties', 'setPrototypeOf', 'set', 'deleteProperty']);
const HELPER_OWNERS = new Set(['Object', 'Reflect']);
const PATTERN_PARTS = ['elements', 'properties', 'value', 'left', 'argument'];

const cache = new WeakMap<CodeIndex, Set<AstNode>>();

// The name a written expression starts from: `key` in `key[0].x = 1`.
function rootOf(node: unknown): AstNode | null {
  if (!isNode(node)) return null;
  const inner = unwrapped(node);
  if (inner.type === 'Identifier') return inner;
  return inner.type === 'MemberExpression' ? rootOf(field(inner, 'object')) : null;
}

// A write: the name it starts from, and whether it changes the object the name holds (`key.push(…)`, `key[0] = 1`) or only binds the name anew (`key = []`).
type Write = { name: AstNode; isMutation: boolean };

function target(node: unknown): Write[] {
  if (!isNode(node)) return [];
  const inner = unwrapped(node);
  const name = rootOf(inner);
  return name ? [{ name, isMutation: inner.type !== 'Identifier' }] : [];
}

// Every name a destructuring assignment writes: `[a, { b }] = pair`.
function patternWrites(node: unknown): Write[] {
  if (!isNode(node)) return [];
  if (node.type === 'Identifier' || node.type === 'MemberExpression') return target(node);
  return PATTERN_PARTS.flatMap((key) => {
    const part = field(node, key);
    return (Array.isArray(part) ? part : [part]).flatMap(patternWrites);
  });
}

function mutated(node: unknown): Write[] {
  const name = rootOf(node);
  return name ? [{ name, isMutation: true }] : [];
}

function calledWrites(call: AstNode): Write[] {
  const callee = field(call, 'callee');
  if (!isNode(callee) || callee.type !== 'MemberExpression') return [];
  const method = nameOf(field(callee, 'property')) ?? '';
  const owner = nameOf(field(callee, 'object')) ?? '';
  const [first] = children(call, 'arguments');
  if (HELPER_OWNERS.has(owner) && MUTATING_HELPERS.has(method)) return mutated(first);
  return MUTATING_METHODS.has(method) ? mutated(field(callee, 'object')) : [];
}

// The writes of a node: assigned, updated, deleted from, changed in place by a method or by Object.assign, or a loop head without a declaration.
function writesOf(node: AstNode): Write[] {
  if (node.type === 'AssignmentExpression') return patternWrites(field(node, 'left'));
  if (node.type === 'UpdateExpression') return target(field(node, 'argument'));
  if (node.type === 'UnaryExpression' && field(node, 'operator') === 'delete') return mutated(field(node, 'argument'));
  if (node.type === 'CallExpression') return calledWrites(node);
  const isLoop = node.type === 'ForInStatement' || node.type === 'ForOfStatement';
  const left = isLoop ? field(node, 'left') : null;
  return isNode(left) && left.type !== 'VariableDeclaration' ? patternWrites(left) : [];
}

// Where a name inside an initial value hands on the object itself, not a value computed from it: `const other = key`, `[key]`, `{ list: key }`, `...key`, `a ?? key`.
const HOLDERS = new Set(['VariableDeclarator', 'ArrayExpression', 'SpreadElement', 'LogicalExpression', 'ConditionalExpression']);

function holdsObject(node: AstNode, parent: AstNode | undefined): boolean {
  if (node.type !== 'Identifier' || !parent) return false;
  if (parent.type === 'Property') return field(parent, 'value') === node;
  if (parent.type === 'ConditionalExpression') return field(parent, 'test') !== node;
  return HOLDERS.has(parent.type) || parent.type.startsWith('TS');
}

type Links = Map<AstNode, Set<AstNode>>;

function link(links: Links, left: AstNode, right: AstNode): void {
  links.set(left, (links.get(left) ?? new Set<AstNode>()).add(right));
  links.set(right, (links.get(right) ?? new Set<AstNode>()).add(left));
}

// Writes, and links between a declaration and those whose object its initial value holds: one object may be changed through either name.
function collect(file: CodeFile, index: CodeIndex, found: Found): void {
  walk(file.source.program, (node, ancestors) => {
    for (const { name, isMutation } of writesOf(node)) {
      const declaration = declarationOf({ node: name, file }, index);
      if (declaration) (isMutation ? found.mutated : found.rebound).add(declaration.node);
    }
    const holder = ancestors.findLast((ancestor) => ancestor.type === 'VariableDeclarator');
    const init = holder ? field(holder, 'init') : null;
    const isInInit = isNode(init) && (init === node || ancestors.includes(init));
    if (!holder || !isInInit || !holdsObject(node, ancestors.at(-1))) return;
    const declaration = declarationOf({ node, file }, index);
    if (declaration && declaration.node !== holder) link(found.links, holder, declaration.node);
  });
}

// What a write reaches: every declaration linked to a written one, through any chain of links.
function spread(written: Set<AstNode>, links: Links): Set<AstNode> {
  const reached = new Set(written);
  const queue = [...written];
  for (let next = queue.pop(); next !== undefined; next = queue.pop()) {
    for (const other of links.get(next) ?? []) {
      if (reached.has(other)) continue;
      reached.add(other);
      queue.push(other);
    }
  }
  return reached;
}

type Found = { rebound: Set<AstNode>; mutated: Set<AstNode>; links: Links };

// The declarations anything in the app writes to after declaring them: bound anew, or changed in place directly or through another name for the same object; found once per index.
export function writtenDeclarations(index: CodeIndex): Set<AstNode> {
  const known = cache.get(index);
  if (known) return known;
  const found: Found = { rebound: new Set(), mutated: new Set(), links: new Map() };
  for (const file of index.files.values()) collect(file, index, found);
  const written = new Set([...found.rebound, ...spread(found.mutated, found.links)]);
  cache.set(index, written);
  return written;
}
