import { basename } from 'node:path';
import type { ParsedSource } from '#src/source/parse-source';
import { isShadowed } from '#src/source/scopes';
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
  const namespaceSet = withAliases(source, new Set(namespaces));
  return { names: new Set([...names, ...destructuredApis(source, namespaceSet)]), namespaces: namespaceSet };
}

// `const api = rq` reaches the namespace under another name, also through a chain of such copies; copying an API itself is already a use.
function withAliases(source: ParsedSource, known: Set<string>): Set<string> {
  const names = new Set(known);
  let size = -1;
  while (size !== names.size) {
    size = names.size;
    walk(source.program, (node) => {
      const id = field(node, 'id');
      const isCopy = node.type === 'VariableDeclarator' && isNode(id) && id.type === 'Identifier' && names.has(nameOf(field(node, 'init')) ?? '');
      if (isCopy) names.add(nameOf(id) ?? '');
    });
  }
  return names;
}

const NOT_REFERENCES: Record<string, string> = { MemberExpression: 'property', Property: 'key' };
const SPECIFIERS = new Set(['ImportSpecifier', 'ImportDefaultSpecifier', 'ImportNamespaceSpecifier', 'ExportSpecifier']);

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
    // `rq.useQuery` is the namespace's only while `rq` is; a parameter named rq is something else.
    const name = node.type === 'MemberExpression' ? nameOf(field(node, 'object')) : nameOf(node);
    if (name !== null && isShadowed(name, ancestors)) return;
    findings.push({ file: source.path, ...source.at(node.start), text: 'sorgu ya da mutasyon adı olan bir use-*.ts hook’unda durmalı' });
  });
  return findings;
}
