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

// Every name a destructuring assignment writes: `[a, { b }] = pair`.
function patternNames(node: unknown): AstNode[] {
  if (!isNode(node)) return [];
  if (node.type === 'Identifier' || node.type === 'MemberExpression') return [rootOf(node)].filter(isNode);
  return PATTERN_PARTS.flatMap((key) => {
    const part = field(node, key);
    return (Array.isArray(part) ? part : [part]).flatMap(patternNames);
  });
}

function calledWrites(call: AstNode): AstNode[] {
  const callee = field(call, 'callee');
  if (!isNode(callee) || callee.type !== 'MemberExpression') return [];
  const method = nameOf(field(callee, 'property')) ?? '';
  const owner = nameOf(field(callee, 'object')) ?? '';
  const [first] = children(call, 'arguments');
  if (HELPER_OWNERS.has(owner) && MUTATING_HELPERS.has(method)) return [rootOf(first)].filter(isNode);
  return MUTATING_METHODS.has(method) ? [rootOf(field(callee, 'object'))].filter(isNode) : [];
}

// The names a node writes to: assigned, updated, deleted from, changed in place by a method or by Object.assign, or a loop head without a declaration.
function writtenNames(node: AstNode): AstNode[] {
  if (node.type === 'AssignmentExpression') return patternNames(field(node, 'left'));
  if (node.type === 'UpdateExpression') return [rootOf(field(node, 'argument'))].filter(isNode);
  if (node.type === 'UnaryExpression' && field(node, 'operator') === 'delete') return [rootOf(field(node, 'argument'))].filter(isNode);
  if (node.type === 'CallExpression') return calledWrites(node);
  const isLoop = node.type === 'ForInStatement' || node.type === 'ForOfStatement';
  const left = isLoop ? field(node, 'left') : null;
  return isNode(left) && left.type !== 'VariableDeclaration' ? patternNames(left) : [];
}

function collect(file: CodeFile, index: CodeIndex, written: Set<AstNode>): void {
  walk(file.source.program, (node) => {
    for (const name of writtenNames(node)) {
      const declaration = declarationOf({ node: name, file }, index);
      if (declaration) written.add(declaration.node);
    }
  });
}

// The declarations anything in the app writes to after declaring them, found once per index.
export function writtenDeclarations(index: CodeIndex): Set<AstNode> {
  const known = cache.get(index);
  if (known) return known;
  const written = new Set<AstNode>();
  for (const file of index.files.values()) collect(file, index, written);
  cache.set(index, written);
  return written;
}
