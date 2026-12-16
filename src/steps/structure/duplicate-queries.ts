import { GRANDPARENT, MAX_ALIASES } from '#src/source/known-names';
import type { ParsedSource } from '#src/source/parse-source';
import { bindingOf } from '#src/source/scopes';
import { field, isNode, nameOf, walk, type AstNode } from '#src/source/walk';
import { codeIndex, declarationOf, type CodeFile, type CodeIndex, type Located } from '#src/steps/i18n/code-index';
import { children, valuesOf } from '#src/steps/i18n/key-sources';
import type { App, Finding } from '#src/types';
import type { ModuleResolver } from './module-resolver';
import { hashKey, NOT_STATIC, staticValue } from './static-values';

// KK 6: one query is written once; the same static key, or the same GraphQL document sent with the same variables, in two query calls is a copy of it.
const QUERY_CALLS = new Set(['useQuery', 'useSuspenseQuery', 'useInfiniteQuery', 'useSuspenseInfiniteQuery', 'useLazyQuery', 'useBackgroundQuery']);
const DOCUMENT_TAGS = new Set(['gql', 'graphql']);
const QUERY_KEY = 'queryKey';
const RELATIVE = /^[./]/;

type Seen = Map<string, string>;

const VARIABLES = 'variables';
const NO_VARIABLES = 'none';

function packageImport(name: string, ancestors: AstNode[]): AstNode | null {
  const binding = bindingOf(name, ancestors);
  const request = binding?.statement.type === 'ImportDeclaration' ? field(binding.statement, 'source') : null;
  const source = isNode(request) ? field(request, 'value') : null;
  return binding && typeof source === 'string' && !RELATIVE.test(source) ? binding.declaration : null;
}

// `rq.useQuery` through the package namespace.
function isNamespaceHook(callee: AstNode, ancestors: AstNode[]): boolean {
  const object = callee.type === 'MemberExpression' && field(callee, 'computed') !== true ? field(callee, 'object') : null;
  const isHook = QUERY_CALLS.has(nameOf(field(callee, 'property')) ?? '');
  return isHook && isNode(object) && object.type === 'Identifier' && packageImport(nameOf(object) ?? '', ancestors)?.type === 'ImportNamespaceSpecifier';
}

// A query hook a package brings, by its own name, an alias or through the package namespace; a local function of the same name is the app's own wrapper.
function isQueryCall(node: AstNode, ancestors: AstNode[]): boolean {
  const callee = node.type === 'CallExpression' ? field(node, 'callee') : null;
  if (!isNode(callee)) return false;
  if (callee.type !== 'Identifier') return isNamespaceHook(callee, ancestors);
  const specifier = packageImport(nameOf(callee) ?? '', ancestors);
  return specifier?.type === 'ImportSpecifier' && QUERY_CALLS.has(nameOf(field(specifier, 'imported')) ?? '');
}

function objectAt(node: unknown, file: CodeFile, index: CodeIndex): Located | null {
  if (!isNode(node)) return null;
  const values = valuesOf({ node, file }, { index, seen: new Set() });
  const [found] = values.found;
  return !values.isOpen && values.found.length === 1 && found?.node.type === 'ObjectExpression' ? found : null;
}

// The entry an options object ends up with, a later entry or spread winning: `{ queryKey: ['x'], ...{ queryKey: ['a'] } }` has `['a']`; `open` when a spread cannot be followed.
function optionEntry(holder: Located, name: string, index: CodeIndex, depth = 0): Located | 'open' | null {
  for (const property of children(holder.node, 'properties').toReversed()) {
    if (property.type !== 'SpreadElement') {
      const value = field(property, 'value');
      if (nameOf(field(property, 'key')) === name && field(property, 'computed') !== true && isNode(value)) return { node: value, file: holder.file };
      continue;
    }
    const spread = depth < MAX_ALIASES ? objectAt(field(property, 'argument'), holder.file, index) : null;
    const found = spread ? optionEntry(spread, name, index, depth + 1) : 'open';
    if (found !== null) return found;
  }
  return null;
}

// TanStack's own key, hashed as it hashes it; a key with any part that depends on run time is not compared.
function keyOf(call: AstNode, file: CodeFile, index: CodeIndex): string | null {
  const [options] = children(call, 'arguments');
  const holder = objectAt(options, file, index);
  const entry = holder ? optionEntry(holder, QUERY_KEY, index) : null;
  const value = entry && entry !== 'open' ? staticValue(entry.node, entry.file, index) : NOT_STATIC;
  return value === NOT_STATIC ? null : hashKey(value);
}

function isDocument(init: unknown): boolean {
  if (!isNode(init)) return false;
  const head = field(init, init.type === 'TaggedTemplateExpression' ? 'tag' : 'callee');
  const isWritten = init.type === 'TaggedTemplateExpression' || init.type === 'CallExpression';
  return isWritten && isNode(head) && DOCUMENT_TAGS.has(nameOf(head) ?? '');
}

// The document a name stands for, followed through `const D = DOC` to where it is written; named by that declaration.
function documentOf(reference: Located, index: CodeIndex): string | null {
  let at: Located = reference;
  for (let hop = 0; hop <= MAX_ALIASES; hop += 1) {
    const declaration = declarationOf(at, index);
    const init = declaration?.node.type === 'VariableDeclarator' ? field(declaration.node, 'init') : null;
    if (!declaration || !isNode(init)) return null;
    if (isDocument(init)) return `${declaration.file.source.path}:${nameOf(field(declaration.node, 'id')) ?? ''}`;
    if (init.type !== 'Identifier') return null;
    at = { node: init, file: declaration.file };
  }
  return null;
}

// A name read as a value: not a property after a dot, not an object key.
function isValueReference(node: AstNode, parent: AstNode | undefined): boolean {
  if (node.type !== 'Identifier' || !parent) return node.type === 'Identifier';
  if (parent.type === 'MemberExpression') return field(parent, 'property') !== node || field(parent, 'computed') === true;
  if (parent.type === 'Property' && field(parent, 'key') === node) return field(parent, 'shorthand') === true;
  return true;
}

// One name inside a query call, with what it takes to read the code around it.
type Reference = { node: AstNode; ancestors: AstNode[]; call: AstNode; file: CodeFile; index: CodeIndex };

// The variables a document is sent with: the argument after it (`request(DOC, vars)`) or Apollo's `variables` option; null when nothing is sent.
function variablesNode({ node, ancestors, call, file, index }: Reference): Located | 'open' | null {
  const parent = ancestors.at(-1);
  if (parent?.type !== 'CallExpression') return 'open';
  const args = children(parent, 'arguments');
  const next = args[args.indexOf(node) + 1];
  if (parent !== call || !next) return next ? { node: next, file } : null;
  const options = objectAt(next, file, index);
  return options ? optionEntry(options, VARIABLES, index) : 'open';
}

// The variables hashed as a key is, or `none`; null when they depend on run time, so each call may send different ones.
function variablesOf(reference: Reference): string | null {
  const { ancestors, file, index } = reference;
  const holder = ancestors.at(-1)?.type === 'Property' ? ancestors.at(GRANDPARENT) : undefined;
  const found = holder?.type === 'ObjectExpression' ? optionEntry({ node: holder, file }, VARIABLES, index) : variablesNode(reference);
  if (found === null) return NO_VARIABLES;
  const value = found === 'open' ? NOT_STATIC : staticValue(found.node, found.file, index);
  return value === NOT_STATIC ? null : hashKey(value);
}

// The GraphQL documents a query call sends, wherever they stand in it (`useQuery(DOC)`, `queryFn: () => api(DOC, vars)`), each with its variables; one whose variables depend on run time is a different query each time.
function documentsIn(call: AstNode, file: CodeFile, index: CodeIndex): { name: string; key: string }[] {
  const documents = new Map<string, string>();
  walk(call, (node, ancestors) => {
    if (!isValueReference(node, ancestors.at(-1))) return;
    const document = documentOf({ node, file }, index);
    const variables = document === null ? null : variablesOf({ node, ancestors, call, file, index });
    if (document !== null && variables !== null) documents.set(`${document}|${variables}`, document.split(':').at(-1) ?? '');
  });
  return [...documents].map(([key, name]) => ({ key, name }));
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
        ...documentsIn(node, file, index).flatMap((document) => remember(documents, document.key, place, `aynı GraphQL belgesi iki sorguda: ${document.name}`)),
      ];
      findings.push(...found.map((finding) => ({ ...at, text: finding.text })));
    });
  }
  return findings;
}
