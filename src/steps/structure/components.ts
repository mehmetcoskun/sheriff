import { basename, extname } from 'node:path';
import type { CallExpression, Class, Declaration, ExportDefaultDeclarationKind, Expression, Statement } from 'oxc-parser';
import { kebab } from '#src/source/kebab';
import type { ParsedSource } from '#src/source/parse-source';
import { walk, type AstNode } from '#src/source/walk';
import type { Finding } from '#src/types';
import { isRouteFile } from './naming';

const COMPONENT_WRAPPERS = new Set(['memo', 'forwardRef']);
const COMPONENT_BASES = new Set(['Component', 'PureComponent']);
const JSX_NODES = new Set(['JSXElement', 'JSXFragment']);
const PASCAL_CASE = /^[A-Z][A-Za-z0-9]*$/;
const COMPONENT_FILE = /\.[jt]sx$/;
const ANONYMOUS_COMPONENT = 'adsız default bileşen';

export function isComponentFile(path: string): boolean {
  return COMPONENT_FILE.test(path);
}

function wrapperName(callee: Expression): string {
  if (callee.type === 'Identifier') return callee.name;
  if (callee.type === 'MemberExpression' && callee.property.type === 'Identifier') return callee.property.name;
  return '';
}

// `memo(X)`, `memo(function X() {})` and `memo(forwardRef(…))` are components; the name is the one they wrap, if any.
function wrappedName(call: CallExpression): string | null {
  const [argument] = call.arguments;
  if (argument?.type === 'Identifier') return PASCAL_CASE.test(argument.name) ? argument.name : null;
  if (argument?.type === 'FunctionExpression') return argument.id?.name ?? null;
  return argument?.type === 'CallExpression' && isWrapperCall(argument) ? wrappedName(argument) : null;
}

function isWrapperCall(node: Expression): node is CallExpression {
  return node.type === 'CallExpression' && COMPONENT_WRAPPERS.has(wrapperName(node.callee));
}

function isComponentClass(node: Class): boolean {
  const base = node.superClass;
  if (base?.type === 'Identifier') return COMPONENT_BASES.has(base.name);
  return base?.type === 'MemberExpression' && base.property.type === 'Identifier' && COMPONENT_BASES.has(base.property.name);
}

function rendersJsx(node: AstNode): boolean {
  let isFound = false;
  walk(node, (child) => {
    if (JSX_NODES.has(child.type)) isFound = true;
  });
  return isFound;
}

function isComponentValue(init: Expression | null): boolean {
  if (!init) return false;
  if (init.type === 'ArrowFunctionExpression' || init.type === 'FunctionExpression') return true;
  return isWrapperCall(init) || (init.type === 'ClassExpression' && isComponentClass(init));
}

function declaredComponents(declaration: Declaration | null): string[] {
  if (!declaration) return [];
  if (declaration.type === 'FunctionDeclaration') return declaration.id && PASCAL_CASE.test(declaration.id.name) ? [declaration.id.name] : [];
  if (declaration.type === 'ClassDeclaration') return declaration.id && isComponentClass(declaration) ? [declaration.id.name] : [];
  if (declaration.type !== 'VariableDeclaration') return [];
  return declaration.declarations.flatMap((declarator) =>
    declarator.id.type === 'Identifier' && PASCAL_CASE.test(declarator.id.name) && isComponentValue(declarator.init) ? [declarator.id.name] : [],
  );
}

function localComponents(body: Statement[]): Set<string> {
  const names = body.flatMap((statement) => {
    if (statement.type === 'ExportNamedDeclaration') return declaredComponents(statement.declaration);
    return statement.type === 'FunctionDeclaration' || statement.type === 'VariableDeclaration' || statement.type === 'ClassDeclaration'
      ? declaredComponents(statement)
      : [];
  });
  return new Set(names);
}

// A default export without a name still is a component when it is a wrapper, a component class or a function that renders JSX.
function defaultComponent(declaration: ExportDefaultDeclarationKind, locals: Set<string>): string[] {
  if (declaration.type === 'Identifier') return locals.has(declaration.name) ? [declaration.name] : [];
  if (declaration.type === 'FunctionDeclaration' && declaration.id) return declaredComponents(declaration);
  if (declaration.type === 'ClassDeclaration' || declaration.type === 'ClassExpression')
    return isComponentClass(declaration) ? [declaration.id?.name ?? ANONYMOUS_COMPONENT] : [];
  if (declaration.type === 'CallExpression') return isWrapperCall(declaration) ? [wrappedName(declaration) ?? ANONYMOUS_COMPONENT] : [];
  const isFunction = ['FunctionDeclaration', 'FunctionExpression', 'ArrowFunctionExpression'].includes(declaration.type);
  return isFunction && rendersJsx(declaration) ? [ANONYMOUS_COMPONENT] : [];
}

function exportedNames(statement: Statement, locals: Set<string>): string[] {
  if (statement.type === 'ExportDefaultDeclaration') return defaultComponent(statement.declaration, locals);
  if (statement.type !== 'ExportNamedDeclaration') return [];
  if (statement.declaration) return declaredComponents(statement.declaration);
  if (statement.source) return [];
  return statement.specifiers.flatMap((specifier) => (specifier.local.type === 'Identifier' && locals.has(specifier.local.name) ? [specifier.local.name] : []));
}

export function exportedComponents(source: ParsedSource): string[] {
  const locals = localComponents(source.program.body);
  return [...new Set(source.program.body.flatMap((statement) => exportedNames(statement, locals)))];
}

// One exported component per file, in the kebab form of its name, so a component is found by its name alone.
export function componentFindings(source: ParsedSource): Finding[] {
  if (!isComponentFile(source.path)) return [];
  const names = exportedComponents(source);
  if (names.length > 1) return [{ file: source.path, text: `bir dosyada birden çok dışa açık bileşen: ${names.join(', ')}` }];
  const [name] = names;
  if (!name || name === ANONYMOUS_COMPONENT || isRouteFile(source.path)) return [];
  const expected = `${kebab(name)}${extname(source.path)}`;
  return basename(source.path) === expected ? [] : [{ file: source.path, text: `${name} bileşeni ${expected} dosyasında durmalı` }];
}
