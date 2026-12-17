import { field, type AstNode } from './walk';

// Nodes under which a name is a type, never a value read at run time: annotations, `typeof x` in a type, type arguments and declarations.
const TYPE_CONTEXTS = new Set([
  'TSTypeAnnotation',
  'TSTypeAliasDeclaration',
  'TSInterfaceDeclaration',
  'TSTypeParameterInstantiation',
  'TSTypeParameterDeclaration',
  'TSTypeQuery',
  'TSTypeReference',
]);
// Patterns an assignment writes through; a default value (`[x = read] = …`) and a computed key are read all the same.
const PATTERN_PARTS = new Set(['ArrayPattern', 'ObjectPattern', 'RestElement']);
const LABELS = new Set(['LabeledStatement', 'BreakStatement', 'ContinueStatement']);
const LOOPS_OF_IN = new Set(['ForInStatement', 'ForOfStatement']);

// Whether `node` is (part of) what an assignment or a for…in/of head writes to, climbing through destructuring.
function isWriteTarget(node: AstNode, ancestors: AstNode[]): boolean {
  let child = node;
  for (let index = ancestors.length - 1; index >= 0; index -= 1) {
    const parent = ancestors[index];
    if (!parent) return false;
    if (parent.type === 'AssignmentExpression') return field(parent, 'left') === child && field(parent, 'operator') === '=';
    if (LOOPS_OF_IN.has(parent.type)) return field(parent, 'left') === child;
    const isPatternStep =
      PATTERN_PARTS.has(parent.type) ||
      (parent.type === 'AssignmentPattern' && field(parent, 'left') === child) ||
      (parent.type === 'Property' && field(parent, 'value') === child);
    if (!isPatternStep) return false;
    child = parent;
  }
  return false;
}

// A name or member read for its value at run time: not a type, a label, a plain assignment or destructuring target, a for…in/of head, or `delete`'s operand. Compound assignments and `++` read the old value, so they count.
export function isValueRead(node: AstNode, ancestors: AstNode[]): boolean {
  const parent = ancestors.at(-1);
  if (parent && LABELS.has(parent.type) && field(parent, 'label') === node) return false;
  if (parent?.type === 'UnaryExpression' && field(parent, 'operator') === 'delete') return false;
  if (ancestors.some((ancestor) => TYPE_CONTEXTS.has(ancestor.type))) return false;
  return !isWriteTarget(node, ancestors);
}
