import type { Node } from 'oxc-parser';

// The kinds oxc gives a node and the fields any of them carries: a type or field name written in a check is held to these, so it names, not repeats.
type NodeType = Node['type'];
type FieldsOf<Each> = Each extends unknown ? keyof Each : never;
export type FieldName = FieldsOf<Node>;
export type AstNode = { type: NodeType; start: number; end: number };

export function isNode(value: unknown): value is AstNode {
  return (
    typeof value === 'object' && value !== null && 'type' in value && typeof value.type === 'string' && 'start' in value && typeof value.start === 'number'
  );
}

function children(node: AstNode): AstNode[] {
  return Object.values(node).flatMap((value: unknown) => {
    if (Array.isArray(value)) return value.filter(isNode);
    return isNode(value) ? [value] : [];
  });
}

// oxc's Visitor gives no parents; checks that judge a node by where it sits walk the tree themselves.
export function walk(root: AstNode, visit: (node: AstNode, ancestors: AstNode[]) => void): void {
  const ancestors: AstNode[] = [];
  const step = (node: AstNode): void => {
    visit(node, ancestors);
    ancestors.push(node);
    for (const child of children(node)) step(child);
    ancestors.pop();
  };
  step(root);
}

// The value a property holds, read from a node the walker passed without narrowing its type.
export function field(node: AstNode, key: FieldName): unknown {
  // Read directly: building every entry of a node for one key was most of what reading the tree cost.
  const value: unknown = Object.hasOwn(node, key) ? Reflect.get(node, key) : undefined;
  return value;
}

// A name or string a node carries, such as an identifier's name or a literal property key's value.
export function nameOf(value: unknown): string | null {
  if (!isNode(value)) return null;
  const name = field(value, 'name') ?? field(value, 'value');
  return typeof name === 'string' ? name : null;
}
