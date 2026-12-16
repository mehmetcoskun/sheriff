import type { ParamPattern } from 'oxc-parser';
import { patternBindings } from './bindings';
import { field, isNode, nameOf, type AstNode } from './walk';

const PATTERNS = new Set(['Identifier', 'ObjectPattern', 'ArrayPattern', 'AssignmentPattern', 'RestElement', 'TSParameterProperty']);
const FUNCTIONS = new Set(['FunctionDeclaration', 'FunctionExpression', 'ArrowFunctionExpression']);

function bindsName(pattern: unknown, name: string): boolean {
  return isPattern(pattern) && patternBindings(pattern).some((binding) => binding.name === name);
}

function isPattern(value: unknown): value is ParamPattern {
  return isNode(value) && PATTERNS.has(value.type);
}

const STATEMENT_LISTS: Record<string, string> = { BlockStatement: 'body', StaticBlock: 'body', SwitchCase: 'consequent' };
const LOOP_HEADS: Record<string, string> = { ForStatement: 'init', ForInStatement: 'left', ForOfStatement: 'left' };

function declaresName(statement: unknown, name: string): boolean {
  if (!isNode(statement)) return false;
  if (statement.type === 'FunctionDeclaration' || statement.type === 'ClassDeclaration') return nameOf(field(statement, 'id')) === name;
  if (statement.type !== 'VariableDeclaration') return false;
  const declarations = field(statement, 'declarations');
  return Array.isArray(declarations) && declarations.some((declarator: unknown) => isNode(declarator) && bindsName(field(declarator, 'id'), name));
}

// What one scope declares: a function's parameters, a block's or case's statements, a loop head or a catch parameter.
function scopeDeclares(scope: AstNode, name: string): boolean {
  if (FUNCTIONS.has(scope.type)) {
    const params = field(scope, 'params');
    return Array.isArray(params) && params.some((param: unknown) => bindsName(param, name));
  }
  const listKey = STATEMENT_LISTS[scope.type];
  if (listKey !== undefined) {
    const statements = field(scope, listKey);
    return Array.isArray(statements) && statements.some((statement: unknown) => declaresName(statement, name));
  }
  const headKey = LOOP_HEADS[scope.type];
  if (headKey !== undefined) return declaresName(field(scope, headKey), name);
  return scope.type === 'CatchClause' && bindsName(field(scope, 'param'), name);
}

// Any enclosing scope that declares the same name hides the import there, as the language's own lookup would.
export function isShadowed(name: string, ancestors: AstNode[]): boolean {
  return ancestors.some((scope) => scopeDeclares(scope, name));
}

// A global such as `parseInt` is also hidden by a declaration at the top of the module, which an import never is.
export function isLocalName(name: string, ancestors: AstNode[]): boolean {
  if (isShadowed(name, ancestors)) return true;
  const program = ancestors.find((ancestor) => ancestor.type === 'Program');
  const body = program ? field(program, 'body') : null;
  return Array.isArray(body) && body.some((statement: unknown) => declaresName(statement, name));
}
