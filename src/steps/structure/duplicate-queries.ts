import { MAX_ALIASES } from '#src/source/known-names';
import type { ParsedSource } from '#src/source/parse-source';
import { bindingOf } from '#src/source/scopes';
import { field, isNode, nameOf, walk, type AstNode } from '#src/source/walk';
import { codeIndex, declarationOf, packageImportOf, type CodeFile, type CodeIndex, type Located } from '#src/steps/i18n/code-index';
import { children } from '#src/steps/i18n/key-sources';
import type { App, Finding } from '#src/types';
import type { ModuleResolver } from './module-resolver';
import { hashKey, NOT_STATIC, objectLiteralOf, propertyName, resolvedExpression, staticValue } from './static-values';
import { writtenDeclarations } from './written-bindings';

const JSON_GLOBAL = 'JSON';

// KK 6: one query is written once; the same static key, or the same GraphQL document sent with the same variables, in two query calls is a copy of it.
const QUERY_CALLS = new Set(['useQuery', 'useSuspenseQuery', 'useInfiniteQuery', 'useSuspenseInfiniteQuery', 'useLazyQuery', 'useBackgroundQuery']);
const DOCUMENT_TAGS = new Set(['gql', 'graphql']);
const QUERY_KEY = 'queryKey';
const RELATIVE = /^[./]/;

type Seen = Map<string, string>;

const VARIABLES = 'variables';
const QUERY_FN = 'queryFn';
const PRINT = 'print';
// Packages whose `print` turns a document into text: graphql, graphql-tag, Apollo.
const TRANSFORMER_PACKAGES = /^(graphql|graphql-tag|@apollo\/client)(\/[\w/-]+)?$/;
// Calls that send a document: graphql-request's `request`/`rawRequest` (also as a client's methods), Apollo's and urql's `client.query`/`mutate`, and the JSON body of a fetch.
const SENDERS = new Set(['request', 'rawRequest', 'query', 'mutate', 'JSON.stringify']);
// urql and Apollo's client take the document as `query` (or `document` in graphql-request's object form).
const DOCUMENT_KEYS = ['query', 'document'];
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
  return objectLiteralOf(node, file, index);
}

// The entry an options object ends up with, a later entry or spread winning: `{ queryKey: ['x'], ...{ queryKey: ['a'] } }` has `['a']`; `open` when a spread or a computed key cannot be known.
function optionEntry(holder: Located, name: string, index: CodeIndex, depth = 0): Located | 'open' | null {
  for (const property of children(holder.node, 'properties').toReversed()) {
    if (property.type !== 'SpreadElement') {
      const key = propertyName(property, holder.file, index);
      const value = field(property, 'value');
      if (key === null) return 'open';
      if (key === name && isNode(value)) return { node: value, file: holder.file };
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

// A document's identity is where it is declared: two functions' own `QUERY` constants are two documents.
type Document = { id: string; name: string };

// The document a name stands for, followed through `const D = DOC` to where it is written.
function documentOf(reference: Located, index: CodeIndex): Document | null {
  let at: Located = reference;
  for (let hop = 0; hop <= MAX_ALIASES; hop += 1) {
    const declaration = declarationOf(at, index);
    const init = declaration?.node.type === 'VariableDeclarator' ? field(declaration.node, 'init') : null;
    // A name bound anew (`target = gql…`) may hold another document by the time it is sent.
    if (!declaration || !isNode(init) || writtenDeclarations(index).has(declaration.node)) return null;
    if (isDocument(init)) return { id: `${declaration.file.source.path}:${String(declaration.node.start)}`, name: nameOf(field(declaration.node, 'id')) ?? '' };
    if (init.type !== 'Identifier') return null;
    at = { node: init, file: declaration.file };
  }
  return null;
}

// A place a document is sent from, with the variables sent beside it: `undefined` when none are, null when they cannot be known.
type Sent = { document: Located; variables: Located | 'open' | undefined };

// `print(DOC)` or `graphql.print(DOC)` turns a document into the text a request sends; only this known transformer, found by its import, carries it.
function isTransformer(node: AstNode, file: CodeFile, index: CodeIndex): boolean {
  const callee = field(node, 'callee');
  if (node.type !== 'CallExpression' || !isNode(callee)) return false;
  const local = callee.type === 'MemberExpression' && nameOf(field(callee, 'property')) === PRINT ? field(callee, 'object') : callee;
  const imported = isNode(local) && local.type === 'Identifier' ? packageImportOf({ node: local, file }, index) : null;
  if (imported === null) return false;
  const [source = '', name = ''] = imported.split('#');
  return TRANSFORMER_PACKAGES.test(source) && (local === callee ? name === PRINT : true);
}

// The document an argument stands for: a name, or one passed through a known transformer; null for anything else.
function documentNode(argument: AstNode, file: CodeFile, index: CodeIndex): AstNode | null {
  if (argument.type === 'Identifier' || argument.type === 'MemberExpression') return argument;
  const [first] = children(argument, 'arguments');
  return isTransformer(argument, file, index) && first ? documentNode(first, file, index) : null;
}

// `{ query: DOC, variables }`, `JSON.stringify({ query: print(DOC), variables })` in a fetch body included.
function sentWith(holder: Located, index: CodeIndex): Sent[] {
  const entry = DOCUMENT_KEYS.map((key) => optionEntry(holder, key, index)).find((found) => found !== null);
  const node = entry && entry !== 'open' ? documentNode(entry.node, entry.file, index) : null;
  if (!entry || entry === 'open' || !node) return [];
  const variables = optionEntry(holder, VARIABLES, index);
  return [{ document: { node, file: entry.file }, variables: variables ?? undefined }];
}

// A call whose result another call takes: `withRetry(request(DOC))`.
function isInsideCall(node: AstNode, parent: AstNode | undefined): boolean {
  return parent?.type === 'CallExpression' && children(parent, 'arguments').includes(node);
}

// What a call is named: `request` in `request(…)`, `client.request(…)`, `JSON.stringify` as `JSON.stringify`.
function calleeName(call: AstNode): string {
  const callee = field(call, 'callee');
  if (!isNode(callee)) return '';
  if (callee.type === 'Identifier') return nameOf(callee) ?? '';
  const owner = nameOf(field(callee, 'object'));
  const method = nameOf(field(callee, 'property')) ?? '';
  return owner === JSON_GLOBAL ? `${JSON_GLOBAL}.${method}` : method;
}

// Inside `queryFn`, only the calls known to send a document, each with its own variables: `request(DOC, vars)`, `client.query({ query: DOC, variables })`, a fetch body `JSON.stringify({ query, variables })`; any other call that takes the document (`getOperationName(DOC)`, `console.debug(DOC)`) sends nothing, and a send call handed to another one without variables may be completed there.
function sentFrom(fn: Located, index: CodeIndex): Sent[] {
  const sent: Sent[] = [];
  walk(fn.node, (node, ancestors) => {
    if (node.type !== 'CallExpression' || !SENDERS.has(calleeName(node))) return;
    const isHandedOn = isInsideCall(node, ancestors.at(-1));
    const args = children(node, 'arguments');
    args.forEach((argument, position) => {
      const next = args[position + 1];
      const document = argument.type === 'ObjectExpression' ? null : documentNode(argument, fn.file, index);
      if (argument.type === 'ObjectExpression') sent.push(...sentWith({ node: argument, file: fn.file }, index));
      else if (document && (next || !isHandedOn))
        sent.push({ document: { node: document, file: fn.file }, variables: next ? { node: next, file: fn.file } : undefined });
    });
  });
  return sent;
}

// Apollo's `useQuery(DOC, { variables })`: the variables option, none without options, unknown when the options cannot be read.
function apolloVariables(second: AstNode | undefined, file: CodeFile, index: CodeIndex): Sent['variables'] {
  if (!second) return undefined;
  const settings = objectAt(second, file, index);
  return settings ? (optionEntry(settings, VARIABLES, index) ?? undefined) : 'open';
}

// The real points a hook sends a document from (Codex 12/4): its own first argument (Apollo `useQuery(DOC, { variables })`), a `query`/`document` option (urql), or a call inside `queryFn`; `meta`, `select` and other options send nothing.
function sentBy(call: AstNode, file: CodeFile, index: CodeIndex): Sent[] {
  const [first, second] = children(call, 'arguments');
  const options = objectAt(first, file, index);
  if (!options) return first ? [{ document: { node: first, file }, variables: apolloVariables(second, file, index) }] : [];
  const queryFn = optionEntry(options, QUERY_FN, index);
  const fn = queryFn && queryFn !== 'open' ? resolvedExpression(queryFn.node, queryFn.file, index) : null;
  return [...sentWith(options, index), ...(fn ? sentFrom(fn, index) : [])];
}

// The variables hashed as a key is, or `none`; null when they depend on run time, so each call may send different ones.
function variablesKey(variables: Sent['variables'], index: CodeIndex): string | null {
  if (variables === undefined) return NO_VARIABLES;
  const value = variables === 'open' ? NOT_STATIC : staticValue(variables.node, variables.file, index);
  return value === NOT_STATIC ? null : hashKey(value);
}

// The GraphQL documents a query call sends, each with its variables; one whose variables depend on run time is a different query each time.
function documentsIn(call: AstNode, file: CodeFile, index: CodeIndex): { name: string; key: string }[] {
  const documents = new Map<string, string>();
  for (const { document, variables } of sentBy(call, file, index)) {
    const found = documentOf(document, index);
    const key = found === null ? null : variablesKey(variables, index);
    if (found !== null && key !== null) documents.set(`${found.id}|${key}`, found.name);
  }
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
