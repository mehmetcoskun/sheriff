import type { ParsedSource } from './parse-source';
import { isShadowed } from './scopes';
import { field, isNode, nameOf, walk, type AstNode } from './walk';

const REACT_PACKAGE = /^(react|preact\/compat)$/;
const CREATE_ELEMENT = 'createElement';
const JSX_NODES = new Set(['JSXElement', 'JSXFragment']);
const FUNCTIONS = new Set(['FunctionDeclaration', 'FunctionExpression', 'ArrowFunctionExpression']);
// Where a function is kept to be called later: its own declaration, a named constant, an object member or an assignment.
const HOLDERS = new Set(['VariableDeclarator', 'Property', 'MethodDefinition', 'PropertyDefinition', 'AssignmentExpression']);

// Names a file reaches React's createElement under: the named import (aliased too) and the default or namespace object.
export type ReactElementNames = { calls: Set<string>; namespaces: Set<string> };

export function reactElementNames(source: ParsedSource): ReactElementNames {
  const names: ReactElementNames = { calls: new Set(), namespaces: new Set() };
  const entries = source.module.staticImports.filter((entry) => REACT_PACKAGE.test(entry.moduleRequest.value)).flatMap((entry) => entry.entries);
  for (const entry of entries) {
    if (entry.importName.name === CREATE_ELEMENT) names.calls.add(entry.localName.value);
    if (entry.importName.name === null) names.namespaces.add(entry.localName.value);
  }
  return names;
}

function reaches(value: unknown, wanted: Set<string>, ancestors: AstNode[]): boolean {
  const name = isNode(value) && value.type === 'Identifier' ? nameOf(value) : null;
  return name !== null && wanted.has(name) && !isShadowed(name, ancestors);
}

// `createElement(…)` or `React.createElement(…)` through React's own binding; `document.createElement` is the DOM's.
function isElementCall(node: AstNode, ancestors: AstNode[], names: ReactElementNames): boolean {
  const callee = field(node, 'callee');
  if (node.type !== 'CallExpression' || !isNode(callee)) return false;
  if (callee.type === 'Identifier') return reaches(callee, names.calls, ancestors);
  const isMember = callee.type === 'MemberExpression' && field(callee, 'computed') !== true && nameOf(field(callee, 'property')) === CREATE_ELEMENT;
  return isMember && reaches(field(callee, 'object'), names.namespaces, ancestors);
}

// An element inside a helper the function only keeps (`const label = () => <b />`) is the helper's, not the function's; one in a callback it hands on (`items.map(…)`, `useMemo(…)`) is its own.
function isInKeptFunction(ancestors: AstNode[]): boolean {
  const nested = ancestors.findIndex((ancestor, position) => position > 0 && FUNCTIONS.has(ancestor.type));
  const inner = ancestors[nested];
  if (!inner) return false;
  const parent = ancestors[nested - 1];
  return inner.type === 'FunctionDeclaration' || (parent !== undefined && HOLDERS.has(parent.type));
}

// Evidence that a function renders: JSX or a call of React's createElement in its body, outside helpers it only keeps.
export function rendersElement(fn: AstNode, names: ReactElementNames): boolean {
  let isFound = false;
  walk(fn, (node, ancestors) => {
    isFound ||= (JSX_NODES.has(node.type) || isElementCall(node, ancestors, names)) && !isInKeptFunction(ancestors);
  });
  return isFound;
}
