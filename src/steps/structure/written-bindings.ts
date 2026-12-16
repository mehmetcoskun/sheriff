import { field, isNode, nameOf, walk, type AstNode, type FieldName } from '#src/source/walk';
import { declarationOf, type CodeFile, type CodeIndex } from '#src/steps/i18n/code-index';
import { children, unwrapped } from '#src/steps/i18n/key-sources';

// R10.0: a value something writes to after its declaration is not known from the declaration alone.
const MUTATING_METHODS = new Set(['push', 'pop', 'shift', 'unshift', 'splice', 'sort', 'reverse', 'fill', 'copyWithin', 'set', 'add', 'delete', 'clear']);
const MUTATING_HELPERS = new Set(['assign', 'defineProperty', 'defineProperties', 'setPrototypeOf', 'set', 'deleteProperty']);
const HELPER_OWNERS = new Set(['Object', 'Reflect']);
const PATTERN_PARTS: FieldName[] = ['elements', 'properties', 'value', 'left', 'argument'];

const cache = new WeakMap<CodeIndex, Set<AstNode>>();
// Deeper changes than this are taken as this deep, so a cycle of containing objects ends.
const MAX_DEPTH = 4;

// The name a written expression starts from, and how many members down it reaches: `key` and 2 in `key[0].x`.
function rootOf(node: unknown, hops = 0): { name: AstNode; hops: number } | null {
  if (!isNode(node)) return null;
  const inner = unwrapped(node);
  if (inner.type === 'Identifier') return { name: inner, hops };
  return inner.type === 'MemberExpression' ? rootOf(field(inner, 'object'), hops + 1) : null;
}

// A write: the name it starts from, and how deep under it the changed object is (`key.push(…)` 0, `key.list.push(…)` 1); null when it only binds the name anew (`key = []`).
type Write = { name: AstNode; depth: number | null };

function target(node: unknown): Write[] {
  const root = rootOf(node);
  return root ? [{ name: root.name, depth: root.hops === 0 ? null : root.hops - 1 }] : [];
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

// The object itself changes: `delete key.x` changes `key`, `key.list.push(…)` changes `key.list`.
function mutated(node: unknown, isOwner: boolean): Write[] {
  const root = rootOf(node);
  return root ? [{ name: root.name, depth: isOwner ? Math.max(0, root.hops - 1) : root.hops }] : [];
}

function calledWrites(call: AstNode): Write[] {
  const callee = field(call, 'callee');
  if (!isNode(callee) || callee.type !== 'MemberExpression') return [];
  const method = nameOf(field(callee, 'property')) ?? '';
  const owner = nameOf(field(callee, 'object')) ?? '';
  const [first] = children(call, 'arguments');
  if (HELPER_OWNERS.has(owner) && MUTATING_HELPERS.has(method)) return mutated(first, false);
  return MUTATING_METHODS.has(method) ? mutated(field(callee, 'object'), false) : [];
}

// The writes of a node: assigned, updated, deleted from, changed in place by a method or by Object.assign, or a loop head without a declaration.
function writesOf(node: AstNode): Write[] {
  if (node.type === 'AssignmentExpression') return patternWrites(field(node, 'left'));
  if (node.type === 'UpdateExpression') return target(field(node, 'argument'));
  if (node.type === 'UnaryExpression' && field(node, 'operator') === 'delete') return mutated(field(node, 'argument'), true);
  if (node.type === 'CallExpression') return calledWrites(node);
  const isLoop = node.type === 'ForInStatement' || node.type === 'ForOfStatement';
  const left = isLoop ? field(node, 'left') : null;
  return isNode(left) && left.type !== 'VariableDeclaration' ? patternWrites(left) : [];
}

// Two names reach one object: it lies `from` deep under one and `at` deep under the other; a change at least `from` deep under the first is a change under the second.
type Edge = { to: AstNode; from: number; at: number };
type Links = Map<AstNode, Edge[]>;

function link(links: Links, holder: { node: AstNode; depth: number }, part: { node: AstNode; depth: number }): void {
  links.set(holder.node, [...(links.get(holder.node) ?? []), { to: part.node, from: holder.depth, at: part.depth }]);
  links.set(part.node, [...(links.get(part.node) ?? []), { to: holder.node, from: part.depth, at: holder.depth }]);
}

// Nodes that hand a value on unchanged; a literal around it holds it one level down, a spread copies its children.
const PASSING = new Set(['LogicalExpression', 'ParenthesizedExpression', 'TSAsExpression', 'TSSatisfiesExpression', 'TSNonNullExpression', 'TSTypeAssertion']);

function isPassedOn(parent: AstNode, child: AstNode): boolean {
  if (parent.type === 'Property') return field(parent, 'value') === child;
  if (parent.type === 'ConditionalExpression') return field(parent, 'test') !== child;
  return PASSING.has(parent.type);
}

type Held = { binding: AstNode; holderDepth: number; partDepth: number };

// Where a value ends up bound: `const other = key` (0, 0), `const list = keys.list` (0, 1), `const pair = [key]` (1, 0), `const copy = [...key]` (1, 1), `other = key` later too.
function heldBy(top: AstNode, ancestors: AstNode[], hops: number): Held | null {
  let child = top;
  let holderDepth = 0;
  let partDepth = hops;
  for (const parent of ancestors.toReversed()) {
    if (parent.type === 'VariableDeclarator') return field(parent, 'init') === child ? { binding: parent, holderDepth, partDepth } : null;
    if (parent.type === 'AssignmentExpression') {
      const left = field(parent, 'left');
      const isBound = field(parent, 'operator') === '=' && field(parent, 'right') === child && isNode(left) && left.type === 'Identifier';
      return isBound ? { binding: left, holderDepth, partDepth } : null;
    }
    if (parent.type === 'ArrayExpression' || parent.type === 'ObjectExpression') holderDepth += 1;
    else if (parent.type === 'SpreadElement') partDepth += 1;
    else if (!isPassedOn(parent, child)) return null;
    child = parent;
  }
  return null;
}

// The member chain a name starts: `keys.list` for `keys`, unless it is called (`keys.list.map(…)` makes a new value).
function chainTop(node: AstNode, ancestors: AstNode[]): { top: AstNode; hops: number; above: AstNode[] } {
  let top = node;
  let at = ancestors.length;
  for (let parent = ancestors[at - 1]; parent?.type === 'MemberExpression' && field(parent, 'object') === top; parent = ancestors[at - 1]) {
    top = parent;
    at -= 1;
  }
  return { top, hops: ancestors.length - at, above: ancestors.slice(0, at) };
}

function bindingDepth(binding: AstNode): number {
  const id = binding.type === 'VariableDeclarator' ? field(binding, 'id') : binding;
  // A destructured name lies one level inside what it is taken from: `const { list } = keys`.
  return isNode(id) && id.type === 'Identifier' ? 0 : 1;
}

type Found = { rebound: Set<AstNode>; changes: [AstNode, number][]; links: Links };

// Writes, and links between names that reach one object: one object may be changed through any of them.
function collect(file: CodeFile, index: CodeIndex, found: Found): void {
  walk(file.source.program, (node, ancestors) => {
    for (const { name, depth } of writesOf(node)) {
      const declaration = declarationOf({ node: name, file }, index);
      if (declaration && depth === null) found.rebound.add(declaration.node);
      else if (declaration && depth !== null) found.changes.push([declaration.node, depth]);
    }
    if (node.type !== 'Identifier') return;
    const { top, hops, above } = chainTop(node, ancestors);
    const held = heldBy(top, above, hops);
    const part = held ? declarationOf({ node, file }, index) : null;
    if (!held || !part) return;
    const holder = held.binding.type === 'VariableDeclarator' ? { node: held.binding, file } : declarationOf({ node: held.binding, file }, index);
    if (!holder || part.node === holder.node) return;
    link(found.links, { node: holder.node, depth: held.holderDepth }, { node: part.node, depth: held.partDepth + bindingDepth(held.binding) });
  });
}

// What a change reaches: every declaration whose object holds, shares or is the changed one, through any chain of links.
function spread(changes: [AstNode, number][], links: Links): Set<AstNode> {
  const seen = new Map<AstNode, Set<number>>();
  const queue = [...changes];
  for (let next = queue.pop(); next !== undefined; next = queue.pop()) {
    const [node, depth] = next;
    const depths = seen.get(node) ?? new Set<number>();
    if (depths.has(depth)) continue;
    seen.set(node, depths.add(depth));
    for (const edge of links.get(node) ?? []) if (depth >= edge.from) queue.push([edge.to, Math.min(MAX_DEPTH, edge.at + depth - edge.from)]);
  }
  return new Set(seen.keys());
}

// The declarations anything in the app writes to after declaring them: bound anew, or changed in place directly or through another name for the same object; found once per index.
export function writtenDeclarations(index: CodeIndex): Set<AstNode> {
  const known = cache.get(index);
  if (known) return known;
  const found: Found = { rebound: new Set(), changes: [], links: new Map() };
  for (const file of index.files.values()) collect(file, index, found);
  const written = new Set([...found.rebound, ...spread(found.changes, found.links)]);
  cache.set(index, written);
  return written;
}
