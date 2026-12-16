import type { ParsedSource } from '#src/source/parse-source';
import { field, walk, type AstNode } from '#src/source/walk';

const UNUSED = '_';
const SCOPES = new Set(['Program', 'FunctionDeclaration', 'FunctionExpression', 'ArrowFunctionExpression', 'StaticBlock']);

type Range = { start: number; end: number };

// `value._` and `{ _: 1 }` name a property, not the binding.
function isPropertyName(node: AstNode, parent: AstNode | undefined): boolean {
  if (!parent) return false;
  if (parent.type === 'MemberExpression') return field(parent, 'property') === node && field(parent, 'computed') !== true;
  if (parent.type === 'Property' || parent.type === 'PropertyDefinition' || parent.type === 'MethodDefinition')
    return field(parent, 'key') === node && field(parent, 'computed') !== true && field(parent, 'shorthand') !== true;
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
  return new Set([...scopes].filter(([, scope]) => reads.some((read) => read >= scope.start && read <= scope.end)).map(([start]) => start));
}
