import type { ParsedSource } from '#src/source/parse-source';
import { bindingOf } from '#src/source/scopes';
import { field, isNode, nameOf, walk, type AstNode } from '#src/source/walk';
import { codeIndex, declarationOf, type CodeFile, type CodeIndex } from '#src/steps/i18n/code-index';
import { children, valuesOf } from '#src/steps/i18n/key-sources';
import type { App, Finding } from '#src/types';
import type { ModuleResolver } from './module-resolver';

// KK 6: one query is written once; the same static key or the same GraphQL document in two query calls is a copy of it.
const QUERY_CALLS = new Set(['useQuery', 'useSuspenseQuery', 'useInfiniteQuery', 'useSuspenseInfiniteQuery', 'useLazyQuery', 'useBackgroundQuery']);
const DOCUMENT_TAGS = new Set(['gql', 'graphql']);
const QUERY_KEY = 'queryKey';
const RELATIVE = /^[./]/;

type Seen = Map<string, string>;

// A query hook a package brings, by its own name or an alias; a local function of the same name is the app's own wrapper.
function isQueryCall(node: AstNode, ancestors: AstNode[]): boolean {
  const callee = node.type === 'CallExpression' ? field(node, 'callee') : null;
  const name = isNode(callee) && callee.type === 'Identifier' ? nameOf(callee) : null;
  const binding = name === null ? null : bindingOf(name, ancestors);
  const request = binding?.statement.type === 'ImportDeclaration' ? field(binding.statement, 'source') : null;
  const source = isNode(request) ? field(request, 'value') : null;
  const imported = binding?.declaration.type === 'ImportSpecifier' ? nameOf(field(binding.declaration, 'imported')) : null;
  return typeof source === 'string' && !RELATIVE.test(source) && imported !== null && QUERY_CALLS.has(imported);
}

// Every element must come to one literal, through constants and `as const` tables; `[ROOTS.customers, 'list']` is static, `[ROOTS.customers, id]` is not.
function staticKey(key: AstNode, file: CodeFile, index: CodeIndex): string | null {
  const values = valuesOf({ node: key, file }, { index, seen: new Set() });
  const [array] = values.found;
  if (values.isOpen || values.found.length !== 1 || array?.node.type !== 'ArrayExpression') return null;
  const parts = children(array.node, 'elements').map((element) => {
    const found = valuesOf({ node: element, file: array.file }, { index, seen: new Set() });
    const [only] = found.found;
    const value = only && only.node.type === 'Literal' ? field(only.node, 'value') : undefined;
    return !found.isOpen && found.found.length === 1 && (typeof value === 'string' || typeof value === 'number') ? value : null;
  });
  return parts.includes(null) ? null : JSON.stringify(parts);
}

function isDocument(init: unknown): boolean {
  if (!isNode(init)) return false;
  const head = field(init, init.type === 'TaggedTemplateExpression' ? 'tag' : 'callee');
  const isWritten = init.type === 'TaggedTemplateExpression' || init.type === 'CallExpression';
  return isWritten && isNode(head) && DOCUMENT_TAGS.has(nameOf(head) ?? '');
}

// The GraphQL documents a query call reads, wherever they stand in it (`useQuery(DOC)`, `queryFn: () => api(DOC)`), named by their declaration.
function documentsIn(call: AstNode, file: CodeFile, index: CodeIndex): string[] {
  const documents = new Set<string>();
  walk(call, (node) => {
    const declaration = node.type === 'Identifier' ? declarationOf({ node, file }, index) : null;
    const init = declaration?.node.type === 'VariableDeclarator' ? field(declaration.node, 'init') : null;
    if (declaration && isDocument(init)) documents.add(`${declaration.file.source.path}:${nameOf(field(declaration.node, 'id')) ?? ''}`);
  });
  return [...documents];
}

function keyOf(call: AstNode, file: CodeFile, index: CodeIndex): string | null {
  const [options] = children(call, 'arguments');
  const entry = options?.type === 'ObjectExpression' ? children(options, 'properties').find((property) => nameOf(field(property, 'key')) === QUERY_KEY) : null;
  const value = entry ? field(entry, 'value') : null;
  return isNode(value) ? staticKey(value, file, index) : null;
}

function remember(seen: Seen, what: string, place: string, text: string): Finding[] {
  const first = seen.get(what);
  if (first === undefined) seen.set(what, place);
  return first === undefined ? [] : [{ file: '', text: `${text} (önce: ${first})` }];
}

export function duplicateQueryFindings(app: App, sources: ParsedSource[], resolve: ModuleResolver): Finding[] {
  const index = codeIndex(sources, app.aliases, resolve);
  const keys: Seen = new Map();
  const documents: Seen = new Map();
  const findings: Finding[] = [];
  for (const file of [...index.files.values()].sort((left, right) => left.source.path.localeCompare(right.source.path))) {
    walk(file.source.program, (node, ancestors) => {
      if (!isQueryCall(node, ancestors)) return;
      const at = { file: file.source.path, ...file.source.at(node.start) };
      const place = `${at.file}:${String(at.line)}`;
      const key = keyOf(node, file, index);
      const found = [
        ...(key === null ? [] : remember(keys, key, place, `aynı queryKey iki sorguda: ${key}`)),
        ...documentsIn(node, file, index).flatMap((document) =>
          remember(documents, document, place, `aynı GraphQL belgesi iki sorguda: ${document.split(':')[1] ?? ''}`),
        ),
      ];
      findings.push(...found.map((finding) => ({ ...at, text: finding.text })));
    });
  }
  return findings;
}
