import { basename } from 'node:path';
import type { ParsedSource } from '#src/source/parse-source';
import { bindingOf } from '#src/source/scopes';
import { field, isNode, nameOf, walk, type AstNode } from '#src/source/walk';
import type { Finding } from '#src/types';

const QUERY_PACKAGE = /^@tanstack\/[\w-]*query$/;
const QUERY_APIS = new Set(['useQuery', 'useMutation', 'useInfiniteQuery', 'useSuspenseQuery', 'useSuspenseInfiniteQuery', 'useQueries', 'useSuspenseQueries']);
const PREFETCH_API = /^usePrefetch/;
const HOOK_FILE = /^use-[a-z0-9-]+\.[cm]?[jt]sx?$/;

type QueryKind = 'namespace' | 'api';

// A chain of copies longer than this is not code anyone writes; the bound only guards against `const a = b, b = a`.
const MAX_COPIES = 16;
const WRAPPED: Record<string, string> = { ParenthesizedExpression: 'expression', TSAsExpression: 'expression', TSNonNullExpression: 'expression' };
const SPECIFIERS = new Set(['ImportSpecifier', 'ImportDefaultSpecifier', 'ImportNamespaceSpecifier', 'ExportSpecifier']);
const FUNCTIONS = new Set(['FunctionDeclaration', 'FunctionExpression', 'ArrowFunctionExpression']);
const NOT_REFERENCES: Record<string, string> = { MemberExpression: 'property', Property: 'key' };

function isQueryApi(name: string): boolean {
  return QUERY_APIS.has(name) || PREFETCH_API.test(name);
}

function unwrapped(value: unknown): unknown {
  const key = isNode(value) ? WRAPPED[value.type] : undefined;
  return isNode(value) && key !== undefined ? unwrapped(field(value, key)) : value;
}

function importKind(specifier: AstNode, statement: AstNode): QueryKind | null {
  if (!QUERY_PACKAGE.test(nameOf(field(statement, 'source')) ?? '')) return null;
  if (specifier.type === 'ImportNamespaceSpecifier') return 'namespace';
  return specifier.type === 'ImportSpecifier' && isQueryApi(nameOf(field(specifier, 'imported')) ?? '') ? 'api' : null;
}

// `const { useQuery: load } = rq` binds `load` to the API taken out of the namespace.
function destructuredKey(pattern: AstNode, name: string): string | null {
  const properties = field(pattern, 'properties');
  for (const property of Array.isArray(properties) ? properties : []) {
    if (isNode(property) && nameOf(field(property, 'value')) === name) return nameOf(field(property, 'key'));
  }
  return null;
}

// What a name is bound to, followed through its declarations: an import, `const api = (rq)`, or `const { useQuery } = api`.
function kindOf(name: string, ancestors: AstNode[], copies: number): QueryKind | null {
  const binding = copies > MAX_COPIES ? null : bindingOf(name, ancestors);
  if (!binding) return null;
  const { declaration, statement, scopes } = binding;
  if (statement.type === 'ImportDeclaration') return importKind(declaration, statement);
  if (declaration.type !== 'VariableDeclarator') return null;
  const init = unwrapped(field(declaration, 'init'));
  const source = isNode(init) && init.type === 'Identifier' ? nameOf(init) : null;
  const id = field(declaration, 'id');
  if (source === null || !isNode(id)) return null;
  const sourceKind = kindOf(source, scopes, copies + 1);
  // Copying the API itself is already its use, reported where it is read; only a namespace passes on through a copy.
  if (id.type === 'Identifier') return sourceKind === 'namespace' ? 'namespace' : null;
  const key = id.type === 'ObjectPattern' ? destructuredKey(id, name) : null;
  return sourceKind === 'namespace' && key !== null && isQueryApi(key) ? 'api' : null;
}

// A name standing where it is declared or used as a key is not a read of the API.
function isDeclaredHere(node: AstNode, ancestors: AstNode[]): boolean {
  const parent = ancestors.at(-1);
  if (!parent) return false;
  if (SPECIFIERS.has(parent.type) || (parent.type === 'VariableDeclarator' && field(parent, 'id') === node)) return true;
  const params = FUNCTIONS.has(parent.type) ? field(parent, 'params') : null;
  if (Array.isArray(params) && params.includes(node)) return true;
  const excludedKey = NOT_REFERENCES[parent.type];
  if (excludedKey !== undefined && field(parent, excludedKey) === node && field(parent, 'computed') !== true) return true;
  return ancestors.some((ancestor) => ancestor.type === 'ObjectPattern' || ancestor.type === 'ArrayPattern');
}

// `useQuery`, its alias, and `rq.useQuery` / `rq['useQuery']` through any copy of the namespace, called or passed on.
function isQueryReference(node: AstNode, ancestors: AstNode[]): boolean {
  if (node.type === 'Identifier') {
    const name = nameOf(node);
    return name !== null && !isDeclaredHere(node, ancestors) && kindOf(name, ancestors, 0) === 'api';
  }
  if (node.type !== 'MemberExpression' || !isQueryApi(nameOf(field(node, 'property')) ?? '')) return false;
  const object = unwrapped(field(node, 'object'));
  const name = isNode(object) && object.type === 'Identifier' ? nameOf(object) : null;
  return name !== null && kindOf(name, ancestors, 0) === 'namespace';
}

// A query named by its own hook file reads as intent; a bare call in a component reads as plumbing.
export function queryHookFindings(source: ParsedSource): Finding[] {
  if (HOOK_FILE.test(basename(source.path))) return [];
  if (!source.module.staticImports.some((entry) => QUERY_PACKAGE.test(entry.moduleRequest.value))) return [];
  const findings: Finding[] = [];
  walk(source.program, (node, ancestors) => {
    if (!isQueryReference(node, ancestors)) return;
    findings.push({ file: source.path, ...source.at(node.start), text: 'sorgu ya da mutasyon adı olan bir use-*.ts hook’unda durmalı' });
  });
  return findings;
}
