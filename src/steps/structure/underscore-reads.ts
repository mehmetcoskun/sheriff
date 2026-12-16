import type { ParsedSource } from '#src/source/parse-source';
import { field, walk, type AstNode } from '#src/source/walk';

const UNUSED = '_';
const SCOPES = new Set(['Program', 'FunctionDeclaration', 'FunctionExpression', 'ArrowFunctionExpression', 'StaticBlock']);

const MEMBER_KEYS = new Set(['Property', 'PropertyDefinition', 'MethodDefinition', 'TSPropertySignature', 'TSMethodSignature']);

type Range = { start: number; end: number };

const contains = (scope: Range, offset: number): boolean => offset >= scope.start && offset <= scope.end;

// A read belongs to the binding of the innermost scope around it, so an inner `_` hides the outer one.
function readBinding(scopes: Map<number, Range>, read: number): number | null {
  const around = [...scopes].filter(([, scope]) => contains(scope, read));
  const [innermost] = around.sort(([, left], [, right]) => right.start - left.start);
  return innermost?.[0] ?? null;
}

// `value._`, `{ _: 1 }` and `{ _: number }` name a property, not the binding.
export function isPropertyName(node: AstNode, parent: AstNode | undefined): boolean {
  if (!parent) return false;
  if (parent.type === 'MemberExpression') return field(parent, 'property') === node && field(parent, 'computed') !== true;
  if (MEMBER_KEYS.has(parent.type)) return field(parent, 'key') === node && field(parent, 'computed') !== true && field(parent, 'shorthand') !== true;
  return false;
}

// `_` promises the value is not used; a binding that its own scope reads breaks that promise. Other `_` bindings in the file do not count.
export function readUnderscoreBindings(source: ParsedSource, bindingStarts: Set<number>): Set<number> {
  const scopes = new Map<number, Range>();
  const reads: number[] = [];
  walk(source.program, (node, ancestors) => {
    if (node.type !== 'Identifier' || field(node, 'name') !== UNUSED || isPropertyName(node, ancestors.at(-1))) return;
    if (!bindingStarts.has(node.start)) {
      reads.push(node.start);
      return;
    }
    const scope = ancestors.findLast((ancestor) => SCOPES.has(ancestor.type)) ?? source.program;
    scopes.set(node.start, { start: scope.start, end: scope.end });
  });
  return new Set(reads.flatMap((read) => readBinding(scopes, read) ?? []));
}
