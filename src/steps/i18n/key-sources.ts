import type { ParsedSource } from '#src/source/parse-source';
import { field, isNode, nameOf, walk, type AstNode } from '#src/source/walk';

// What the names of one file stand for, as far as a translation key can travel through them.
export type FileFacts = {
  constants: Map<string, AstNode>;
  // Local import name to the name the other module exports.
  imports: Map<string, string>;
  // An identifier that is a callback parameter, to the collection the callback walks.
  iterated: Map<number, AstNode>;
  // An identifier that reads a parameter, to the arguments the function's callers in this file pass there.
  parameters: Map<number, AstNode[]>;
  app: Map<string, Located>;
};
// A value node together with the file it is written in, so its own names resolve there.
export type Located = { node: AstNode; facts: FileFacts };
// Constants each file exports by name, so `t(PLAN_LABEL_KEY[plan])` reaches the object in another file.
type AppConstants = Map<string, Located>;

const TRANSPARENT = new Set(['ParenthesizedExpression', 'TSAsExpression', 'TSSatisfiesExpression', 'TSNonNullExpression', 'JSXExpressionContainer']);
const FUNCTIONS = new Set(['FunctionDeclaration', 'FunctionExpression', 'ArrowFunctionExpression']);
const ITERATORS = new Set(['map', 'forEach', 'flatMap', 'filter', 'find', 'some', 'every']);

export function unwrapped(node: AstNode): AstNode {
  const inner = field(node, 'expression');
  return TRANSPARENT.has(node.type) && isNode(inner) ? unwrapped(inner) : node;
}

export function children(node: AstNode, key: string): AstNode[] {
  const value = field(node, key);
  return Array.isArray(value) ? value.filter(isNode) : [];
}

function constantsOf(source: ParsedSource): Map<string, AstNode> {
  const constants = new Map<string, AstNode>();
  walk(source.program, (node) => {
    if (node.type !== 'VariableDeclaration' || field(node, 'kind') !== 'const') return;
    for (const declarator of children(node, 'declarations')) {
      const id = field(declarator, 'id');
      const init = field(declarator, 'init');
      if (isNode(id) && id.type === 'Identifier' && isNode(init)) constants.set(nameOf(id) ?? '', init);
    }
  });
  return constants;
}

function importsOf(source: ParsedSource): Map<string, string> {
  const entries = source.module.staticImports.flatMap((entry) => entry.entries);
  return new Map(
    entries.flatMap((entry) => (entry.importName.kind === 'Name' && entry.importName.name ? [[entry.localName.value, entry.importName.name]] : [])),
  );
}

// `ITEMS.map((item) => t(item.title))`: every read of `item` stands for an element of ITEMS.
function iteratedOf(source: ParsedSource): Map<number, AstNode> {
  const bound = new Map<string, AstNode>();
  walk(source.program, (node) => {
    const callee = field(node, 'callee');
    if (node.type !== 'CallExpression' || !isNode(callee) || callee.type !== 'MemberExpression') return;
    const collection = field(callee, 'object');
    const [callback] = children(node, 'arguments');
    const [param] = callback ? children(callback, 'params') : [];
    if (ITERATORS.has(nameOf(field(callee, 'property')) ?? '') && isNode(collection) && param?.type === 'Identifier')
      bound.set(nameOf(param) ?? '', collection);
  });
  const iterated = new Map<number, AstNode>();
  walk(source.program, (node) => {
    const collection = node.type === 'Identifier' ? bound.get(nameOf(node) ?? '') : undefined;
    if (collection) iterated.set(node.start, collection);
  });
  return iterated;
}

function functionName(fn: AstNode, parent: AstNode | undefined): string | null {
  const own = nameOf(field(fn, 'id'));
  if (own !== null) return own;
  return parent?.type === 'VariableDeclarator' ? nameOf(field(parent, 'id')) : null;
}

// `function save(failureKey) { t(failureKey) }` and `save('a.failed')` in the same file: the read stands for every argument passed there.
function parametersOf(source: ParsedSource): Map<number, AstNode[]> {
  const calls = new Map<string, AstNode[]>();
  walk(source.program, (node) => {
    const callee = field(node, 'callee');
    const name = node.type === 'CallExpression' && isNode(callee) ? nameOf(callee) : null;
    if (name !== null) calls.set(name, [...(calls.get(name) ?? []), node]);
  });
  const parameters = new Map<number, AstNode[]>();
  walk(source.program, (node, ancestors) => {
    if (node.type !== 'Identifier') return;
    const index = ancestors.findLastIndex(
      (ancestor) => FUNCTIONS.has(ancestor.type) && children(ancestor, 'params').some((param) => nameOf(param) === nameOf(node)),
    );
    const fn = ancestors[index];
    const name = fn ? functionName(fn, ancestors[index - 1]) : null;
    if (!fn || name === null) return;
    const position = children(fn, 'params').findIndex((param) => nameOf(param) === nameOf(node));
    parameters.set(
      node.start,
      (calls.get(name) ?? []).flatMap((call) => [children(call, 'arguments')[position]].filter(isNode)),
    );
  });
  return parameters;
}

function fileFacts(source: ParsedSource, app: AppConstants): FileFacts {
  return { constants: constantsOf(source), imports: importsOf(source), iterated: iteratedOf(source), parameters: parametersOf(source), app };
}

function exportedConstants(source: ParsedSource): string[] {
  return source.program.body.flatMap((statement) => {
    const declaration = statement.type === 'ExportNamedDeclaration' ? statement.declaration : null;
    if (declaration?.type !== 'VariableDeclaration' || declaration.kind !== 'const') return [];
    return declaration.declarations.flatMap((declarator) => (declarator.id.type === 'Identifier' ? [declarator.id.name] : []));
  });
}

// Every file's facts, with exported constants shared app-wide; the same app map is filled in place so files can reach each other.
export function appFacts(sources: ParsedSource[]): Map<string, FileFacts> {
  const app: AppConstants = new Map();
  const perFile = new Map<string, FileFacts>();
  for (const source of sources) {
    const facts = fileFacts(source, app);
    perFile.set(source.path, facts);
    for (const name of exportedConstants(source)) {
      const init = facts.constants.get(name);
      if (init) app.set(name, { node: init, facts });
    }
  }
  return perFile;
}
