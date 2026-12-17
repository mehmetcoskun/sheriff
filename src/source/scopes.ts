import type { ParamPattern } from 'oxc-parser';
import { patternBindings } from './bindings';
import { FUNCTIONS } from './known-names';
import { field, isNode, nameOf, type AstNode, type FieldName } from './walk';

const PATTERNS = new Set(['Identifier', 'ObjectPattern', 'ArrayPattern', 'AssignmentPattern', 'RestElement', 'TSParameterProperty']);
const EXPORTS = new Set(['ExportNamedDeclaration', 'ExportDefaultDeclaration']);

// A declarator, function, class, import specifier or the parameter's function / catch clause; `scopes` resolve what its initializer reads.
export type Binding = { declaration: AstNode; statement: AstNode; scopes: AstNode[] };

function bindsName(pattern: unknown, name: string): boolean {
  return isPattern(pattern) && patternBindings(pattern).some((binding) => binding.name === name);
}

function isPattern(value: unknown): value is ParamPattern {
  return isNode(value) && PATTERNS.has(value.type);
}

const STATEMENT_LISTS: Record<string, FieldName> = { Program: 'body', BlockStatement: 'body', StaticBlock: 'body', SwitchCase: 'consequent' };
const LOOP_HEADS: Record<string, FieldName> = { ForStatement: 'init', ForInStatement: 'left', ForOfStatement: 'left' };

function importDeclaration(statement: AstNode, name: string): AstNode | null {
  const specifiers = field(statement, 'specifiers');
  const found = Array.isArray(specifiers) ? specifiers.find((specifier: unknown) => isNode(specifier) && nameOf(field(specifier, 'local')) === name) : null;
  return isNode(found) ? found : null;
}

// The node in one statement that declares the name, through `export` and `import`.
function declarationIn(statement: unknown, name: string): AstNode | null {
  if (!isNode(statement)) return null;
  const exported = EXPORTS.has(statement.type) ? field(statement, 'declaration') : null;
  if (isNode(exported)) return declarationIn(exported, name);
  if (statement.type === 'ImportDeclaration') return importDeclaration(statement, name);
  if (statement.type === 'FunctionDeclaration' || statement.type === 'ClassDeclaration' || statement.type === 'TSEnumDeclaration')
    return nameOf(field(statement, 'id')) === name ? statement : null;
  if (statement.type !== 'VariableDeclaration') return null;
  const declarations = field(statement, 'declarations');
  const found = Array.isArray(declarations) ? declarations.find((declarator: unknown) => isNode(declarator) && bindsName(field(declarator, 'id'), name)) : null;
  return isNode(found) ? found : null;
}

type Declared = { declaration: AstNode; statement: AstNode };

function inList(statements: unknown, name: string): Declared | null {
  for (const statement of Array.isArray(statements) ? statements : []) {
    const declaration = declarationIn(statement, name);
    if (declaration && isNode(statement)) return { declaration, statement };
  }
  return null;
}

// A scope's answer for a name never changes, and every name in a file asks the module scope: each is found once.
const answers = new WeakMap<AstNode, Map<string, Declared | null>>();

function scopeDeclaration(scope: AstNode, name: string): Declared | null {
  const known = answers.get(scope) ?? new Map<string, Declared | null>();
  answers.set(scope, known);
  const answer = known.get(name);
  if (answer !== undefined) return answer;
  const found = findInScope(scope, name);
  known.set(name, found);
  return found;
}

// Statements a `var` in a nested block belongs to the enclosing function or module from; nested functions keep their own.
const VAR_BLOCKS: Record<string, FieldName[]> = {
  BlockStatement: ['body'],
  IfStatement: ['consequent', 'alternate'],
  ForStatement: ['init', 'body'],
  ForInStatement: ['left', 'body'],
  ForOfStatement: ['left', 'body'],
  WhileStatement: ['body'],
  DoWhileStatement: ['body'],
  LabeledStatement: ['body'],
  TryStatement: ['block', 'handler', 'finalizer'],
  CatchClause: ['body'],
  SwitchStatement: ['cases'],
  SwitchCase: ['consequent'],
};

function hoistedVar(node: unknown, name: string): Declared | null {
  if (Array.isArray(node)) {
    for (const item of node) {
      const found = hoistedVar(item, name);
      if (found) return found;
    }
    return null;
  }
  if (!isNode(node)) return null;
  if (node.type === 'VariableDeclaration' && field(node, 'kind') === 'var') {
    const declaration = declarationIn(node, name);
    return declaration ? { declaration, statement: node } : null;
  }
  for (const key of VAR_BLOCKS[node.type] ?? []) {
    const found = hoistedVar(field(node, key), name);
    if (found) return found;
  }
  return null;
}

// What a parameter's default value sees of its function: the parameters and the function expression's own name, never a `var` of the body.
function inParams(scope: AstNode, name: string): Declared | null {
  const params = field(scope, 'params');
  if (Array.isArray(params) && params.some((param: unknown) => bindsName(param, name))) return { declaration: scope, statement: scope };
  return scope.type === 'FunctionExpression' && nameOf(field(scope, 'id')) === name ? { declaration: scope, statement: scope } : null;
}

// A function's parameters, then its own name when it is an expression (`function walk() { walk… }`), then a `var` anywhere in its body.
function inFunction(scope: AstNode, name: string): Declared | null {
  const own = inParams(scope, name);
  if (own) return own;
  const body = field(scope, 'body');
  return isNode(body) && body.type === 'BlockStatement' ? hoistedVar(field(body, 'body'), name) : null;
}

// What one scope declares: a function's parameters and hoisted vars, a class expression's own name, a statement list (the module's included), a loop head or a catch parameter.
function findInScope(scope: AstNode, name: string): Declared | null {
  if (FUNCTIONS.has(scope.type)) return inFunction(scope, name);
  if (scope.type === 'ClassExpression') return nameOf(field(scope, 'id')) === name ? { declaration: scope, statement: scope } : null;
  const listKey = STATEMENT_LISTS[scope.type];
  if (scope.type === 'Program') return inList(field(scope, 'body'), name) ?? hoistedVar(field(scope, 'body'), name);
  if (listKey !== undefined) return inList(field(scope, listKey), name);
  const headKey = LOOP_HEADS[scope.type];
  if (headKey !== undefined) return inList([field(scope, headKey)], name);
  return scope.type === 'CatchClause' && bindsName(field(scope, 'param'), name) ? { declaration: scope, statement: scope } : null;
}

// The nearest declaration of a name, as the language's own lookup finds it; null for a global.
export function bindingOf(name: string, ancestors: AstNode[]): Binding | null {
  for (let index = ancestors.length - 1; index >= 0; index -= 1) {
    const scope = ancestors[index];
    if (!scope) continue;
    const params = field(scope, 'params');
    const isFromParams = Array.isArray(params) && params.includes(ancestors[index + 1]);
    const found = isFromParams ? inParams(scope, name) : scopeDeclaration(scope, name);
    if (found) return { ...found, scopes: ancestors.slice(0, index + 1) };
  }
  return null;
}

// Any enclosing scope below the module that declares the same name hides an import there.
export function isShadowed(name: string, ancestors: AstNode[]): boolean {
  const binding = bindingOf(name, ancestors);
  return binding !== null && binding.scopes.at(-1)?.type !== 'Program';
}

// A global such as `parseInt` is also hidden by the module's own declaration, import or export of the name.
export function isLocalName(name: string, ancestors: AstNode[]): boolean {
  return bindingOf(name, ancestors) !== null;
}
