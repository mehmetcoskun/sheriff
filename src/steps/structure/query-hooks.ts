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
  return { names: new Set(names), namespaces: new Set(namespaces) };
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

// A parameter or local variable of the same name inside a function hides the import there.
function isShadowed(name: string, ancestors: AstNode[]): boolean {
  return ancestors.some((ancestor) => {
    if (!FUNCTIONS.has(ancestor.type)) return false;
    const params = field(ancestor, 'params');
    if (Array.isArray(params) && params.some((param: unknown) => bindsName(param, name))) return true;
    const body = field(ancestor, 'body');
    const statements = isNode(body) ? field(body, 'body') : null;
    return Array.isArray(statements) && statements.some((statement: unknown) => declaresName(statement, name));
  });
}

function declaresName(statement: unknown, name: string): boolean {
  if (!isNode(statement) || statement.type !== 'VariableDeclaration') return false;
  const declarations = field(statement, 'declarations');
  return Array.isArray(declarations) && declarations.some((declarator: unknown) => isNode(declarator) && bindsName(field(declarator, 'id'), name));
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
    if (!isQueryReference(node, ancestors.at(-1), imports)) return;
    const name = field(node, 'name');
    if (typeof name === 'string' && isShadowed(name, ancestors)) return;
    findings.push({ file: source.path, ...source.at(node.start), text: 'sorgu ya da mutasyon adı olan bir use-*.ts hook’unda durmalı' });
  });
  return findings;
}
