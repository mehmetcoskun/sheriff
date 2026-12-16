import { basename } from 'node:path';
import type { ParamPattern } from 'oxc-parser';
import { patternBindings } from '#src/source/bindings';
import type { ParsedSource } from '#src/source/parse-source';
import { field, isNode, nameOf, walk, type AstNode } from '#src/source/walk';
import type { Finding } from '#src/types';

const QUERY_PACKAGE = /^@tanstack\/[\w-]*query$/;
const QUERY_APIS = new Set(['useQuery', 'useMutation', 'useInfiniteQuery', 'useSuspenseQuery', 'useSuspenseInfiniteQuery', 'useQueries', 'useSuspenseQueries']);
const PREFETCH_API = /^usePrefetch/;
const HOOK_FILE = /^use-[a-z0-9-]+\.[cm]?[jt]sx?$/;

type QueryImports = { names: Set<string>; namespaces: Set<string> };

function isQueryApi(name: string): boolean {
  return QUERY_APIS.has(name) || PREFETCH_API.test(name);
}

// Calls are matched by the imported symbol, so an alias still counts and a same-named local function does not.
function queryImports(source: ParsedSource): QueryImports {
  const imports = source.module.staticImports.filter((entry) => QUERY_PACKAGE.test(entry.moduleRequest.value));
  const entries = imports.flatMap((entry) => entry.entries);
  const names = entries.filter((entry) => entry.importName.kind === 'Name' && isQueryApi(entry.importName.name ?? '')).map((entry) => entry.localName.value);
  const namespaces = entries.filter((entry) => entry.importName.kind === 'NamespaceObject').map((entry) => entry.localName.value);
  return { names: new Set([...names, ...destructuredApis(source, new Set(namespaces))]), namespaces: new Set(namespaces) };
}

const PATTERNS = new Set(['Identifier', 'ObjectPattern', 'ArrayPattern', 'AssignmentPattern', 'RestElement', 'TSParameterProperty']);
const FUNCTIONS = new Set(['FunctionDeclaration', 'FunctionExpression', 'ArrowFunctionExpression']);
const NOT_REFERENCES: Record<string, string> = { MemberExpression: 'property', Property: 'key' };
const SPECIFIERS = new Set(['ImportSpecifier', 'ImportDefaultSpecifier', 'ImportNamespaceSpecifier', 'ExportSpecifier']);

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
function isShadowed(name: string, ancestors: AstNode[]): boolean {
  return ancestors.some((scope) => scopeDeclares(scope, name));
}

// `const { useQuery } = rq` and `const { useQuery: load } = rq` take the API out of a namespace import under a local name.
function destructuredApis(source: ParsedSource, namespaces: Set<string>): string[] {
  const names: string[] = [];
  walk(source.program, (node) => {
    if (node.type !== 'VariableDeclarator' || !namespaces.has(nameOf(field(node, 'init')) ?? '')) return;
    const pattern = field(node, 'id');
    const properties = isNode(pattern) && pattern.type === 'ObjectPattern' ? field(pattern, 'properties') : [];
    for (const property of Array.isArray(properties) ? properties : []) {
      const value = isNode(property) ? nameOf(field(property, 'value')) : null;
      if (isNode(property) && isQueryApi(nameOf(field(property, 'key')) ?? '') && value !== null) names.push(value);
    }
  });
  return names;
}

// The name a destructuring declares is where the API arrives, not a use of it; its pattern sits above the property.
const PATTERN_DEPTH = -2;
function isBinding(ancestors: AstNode[]): boolean {
  return ancestors.at(PATTERN_DEPTH)?.type === 'ObjectPattern';
}

// `useQuery`, its alias and `rq.useQuery` / `rq['useQuery']` all reach the same API, called or passed on.
function isQueryReference(node: AstNode, parent: AstNode | undefined, imports: QueryImports): boolean {
  if (node.type === 'Identifier') {
    const name = nameOf(node);
    const excludedKey = parent ? NOT_REFERENCES[parent.type] : undefined;
    const isName = parent !== undefined && excludedKey !== undefined && field(parent, excludedKey) === node && field(parent, 'computed') !== true;
    return name !== null && imports.names.has(name) && !isName && !SPECIFIERS.has(parent?.type ?? '');
  }
  if (node.type !== 'MemberExpression') return false;
  const objectName = nameOf(field(node, 'object'));
  const propertyName = nameOf(field(node, 'property'));
  return objectName !== null && imports.namespaces.has(objectName) && propertyName !== null && isQueryApi(propertyName);
}

// A query named by its own hook file reads as intent; a bare call in a component reads as plumbing.
export function queryHookFindings(source: ParsedSource): Finding[] {
  if (HOOK_FILE.test(basename(source.path))) return [];
  const imports = queryImports(source);
  if (imports.names.size === 0 && imports.namespaces.size === 0) return [];
  const findings: Finding[] = [];
  walk(source.program, (node, ancestors) => {
    if (!isQueryReference(node, ancestors.at(-1), imports) || isBinding(ancestors)) return;
    const name = field(node, 'name');
    if (typeof name === 'string' && isShadowed(name, ancestors)) return;
    findings.push({ file: source.path, ...source.at(node.start), text: 'sorgu ya da mutasyon adı olan bir use-*.ts hook’unda durmalı' });
  });
  return findings;
}
