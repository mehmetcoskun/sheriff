import { basename } from 'node:path';
import type { Declaration, Expression, Statement } from 'oxc-parser';
import type { ParsedSource } from '#src/source/parse-source';
import type { Finding } from '#src/types';
import { isRouteFile } from './naming';

const COMPONENT_WRAPPERS = new Set(['memo', 'forwardRef']);
const PASCAL_CASE = /^[A-Z][A-Za-z0-9]*$/;

function wrapperName(callee: Expression): string {
  if (callee.type === 'Identifier') return callee.name;
  if (callee.type === 'MemberExpression' && callee.property.type === 'Identifier') return callee.property.name;
  return '';
}

function isComponentValue(init: Expression | null): boolean {
  if (!init) return false;
  if (init.type === 'ArrowFunctionExpression' || init.type === 'FunctionExpression') return true;
  return init.type === 'CallExpression' && COMPONENT_WRAPPERS.has(wrapperName(init.callee));
}

function declaredComponents(declaration: Declaration | null): string[] {
  if (!declaration) return [];
  if (declaration.type === 'FunctionDeclaration') return declaration.id && PASCAL_CASE.test(declaration.id.name) ? [declaration.id.name] : [];
  if (declaration.type !== 'VariableDeclaration') return [];
  return declaration.declarations.flatMap((declarator) =>
    declarator.id.type === 'Identifier' && PASCAL_CASE.test(declarator.id.name) && isComponentValue(declarator.init) ? [declarator.id.name] : [],
  );
}

function localComponents(body: Statement[]): Set<string> {
  const names = body.flatMap((statement) => {
    if (statement.type === 'FunctionDeclaration' || statement.type === 'VariableDeclaration') return declaredComponents(statement);
    if (statement.type === 'ExportNamedDeclaration') return declaredComponents(statement.declaration);
    return [];
  });
  return new Set(names);
}

function exportedNames(statement: Statement, locals: Set<string>): string[] {
  if (statement.type === 'ExportNamedDeclaration') {
    if (statement.declaration) return declaredComponents(statement.declaration);
    if (statement.source) return [];
    return statement.specifiers.flatMap((specifier) =>
      specifier.local.type === 'Identifier' && locals.has(specifier.local.name) ? [specifier.local.name] : [],
    );
  }
  if (statement.type !== 'ExportDefaultDeclaration') return [];
  const { declaration } = statement;
  if (declaration.type === 'FunctionDeclaration') return declaredComponents(declaration);
  return declaration.type === 'Identifier' && locals.has(declaration.name) ? [declaration.name] : [];
}

export function exportedComponents(source: ParsedSource): string[] {
  const locals = localComponents(source.program.body);
  return [...new Set(source.program.body.flatMap((statement) => exportedNames(statement, locals)))];
}

export function kebab(name: string): string {
  return name.replace(/([a-z0-9])([A-Z])/g, '$1-$2').toLowerCase();
}

export function componentFindings(source: ParsedSource): Finding[] {
  if (!source.path.endsWith('.tsx')) return [];
  const names = exportedComponents(source);
  if (names.length > 1) return [{ file: source.path, text: `bir dosyada birden çok dışa açık bileşen: ${names.join(', ')}` }];
  const [name] = names;
  if (!name || isRouteFile(source.path)) return [];
  const expected = `${kebab(name)}.tsx`;
  return basename(source.path) === expected ? [] : [{ file: source.path, text: `${name} bileşeni ${expected} dosyasında durmalı` }];
}
