import { basename } from 'node:path';
import { Visitor, type Expression } from 'oxc-parser';
import type { ParsedSource } from '#src/source/parse-source';
import type { Finding } from '#src/types';

const QUERY_PACKAGE = /^@tanstack\/[\w-]*query$/;
const QUERY_APIS = new Set(['useQuery', 'useMutation', 'useInfiniteQuery', 'useSuspenseQuery', 'useSuspenseInfiniteQuery', 'useQueries', 'useSuspenseQueries']);
const PREFETCH_API = /^usePrefetch/;
const HOOK_FILE = /^use-[a-z0-9-]+\.tsx?$/;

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

function isQueryCall(callee: Expression, imports: QueryImports): boolean {
  if (callee.type === 'Identifier') return imports.names.has(callee.name);
  if (callee.type !== 'MemberExpression' || callee.object.type !== 'Identifier' || callee.property.type !== 'Identifier') return false;
  return imports.namespaces.has(callee.object.name) && isQueryApi(callee.property.name);
}

// A query named by its own hook file reads as intent; a bare call in a component reads as plumbing.
export function queryHookFindings(source: ParsedSource): Finding[] {
  if (HOOK_FILE.test(basename(source.path))) return [];
  const imports = queryImports(source);
  if (imports.names.size === 0 && imports.namespaces.size === 0) return [];
  const findings: Finding[] = [];
  new Visitor({
    CallExpression(node) {
      if (!isQueryCall(node.callee, imports)) return;
      findings.push({ file: source.path, line: source.lineOf(node.start), text: 'sorgu ya da mutasyon adı olan bir use-*.ts hook’unda durmalı' });
    },
  }).visit(source.program);
  return findings;
}
