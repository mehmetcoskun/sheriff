import type { ParsedSource } from '#src/source/parse-source';
import { reactElementNames, rendersElement } from '#src/source/react-elements';
import { field, isNode, nameOf, walk, type AstNode } from '#src/source/walk';

// A name inside a component's first parameter: the checker resolves the parameter's type there and lists the declarations of its props.
export type PropsQuery = { name: string; start: number; end: number };

const FUNCTIONS = new Set(['FunctionDeclaration', 'FunctionExpression', 'ArrowFunctionExpression']);
const WRAPPERS = new Set(['memo', 'forwardRef']);
const COMPONENT_NAME = /^[A-Z]/;

const query = (name: string, start: number): PropsQuery => ({ name, start, end: start + name.length });

function calleeName(call: AstNode | undefined): string | null {
  if (call?.type !== 'CallExpression') return null;
  const callee = field(call, 'callee');
  if (!isNode(callee)) return null;
  return callee.type === 'MemberExpression' ? nameOf(field(callee, 'property')) : nameOf(callee);
}

// Named like a component or wrapped by memo/forwardRef; whether it renders is asked only then, since that walks the whole body.
function isNamedComponent(fn: AstNode, ancestors: AstNode[]): boolean {
  if (WRAPPERS.has(calleeName(ancestors.at(-1)) ?? '')) return true;
  const declarator = ancestors.findLast((ancestor) => ancestor.type === 'VariableDeclarator');
  const name = nameOf(field(fn, 'id')) ?? (declarator ? nameOf(field(declarator, 'id')) : null);
  return name !== null && COMPONENT_NAME.test(name);
}

function firstName(pattern: unknown): PropsQuery | null {
  if (!isNode(pattern)) return null;
  const name = pattern.type === 'Identifier' ? nameOf(pattern) : null;
  if (name !== null) return query(name, pattern.start);
  if (pattern.type === 'AssignmentPattern') return firstName(field(pattern, 'left'));
  if (pattern.type === 'RestElement') return firstName(field(pattern, 'argument'));
  const properties = pattern.type === 'ObjectPattern' ? field(pattern, 'properties') : null;
  const [first] = Array.isArray(properties) ? properties : [];
  if (!isNode(first)) return null;
  if (first.type === 'RestElement') return firstName(first);
  const key = field(first, 'key');
  const keyName = isNode(key) && key.type === 'Identifier' ? nameOf(key) : null;
  return keyName !== null && isNode(key) ? query(keyName, key.start) : firstName(field(first, 'value'));
}

// A component without parameters is asked about by its own name, whose type (`FC<Props>`) still lists the props.
function ownName(fn: AstNode, ancestors: AstNode[]): PropsQuery | null {
  const id = field(fn, 'id') ?? field(ancestors.findLast((ancestor) => ancestor.type === 'VariableDeclarator') ?? fn, 'id');
  const name = nameOf(id);
  return name !== null && isNode(id) && id.type === 'Identifier' ? query(name, id.start) : null;
}

// Components are functions that render (JSX or React's createElement); their props type is found by the checker, not by its name.
export function propsQueries(source: ParsedSource): PropsQuery[] {
  const names = reactElementNames(source);
  const queries: PropsQuery[] = [];
  walk(source.program, (node, ancestors) => {
    if (!FUNCTIONS.has(node.type) || !isNamedComponent(node, ancestors) || !rendersElement(node, names)) return;
    const params = field(node, 'params');
    const found = (Array.isArray(params) ? firstName(params[0]) : null) ?? ownName(node, ancestors);
    if (found) queries.push(found);
  });
  return queries;
}
