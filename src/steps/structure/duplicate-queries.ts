import { MAX_ALIASES } from '#src/source/known-names';
import type { ParsedSource } from '#src/source/parse-source';
import { bindingOf } from '#src/source/scopes';
import { field, isNode, nameOf, walk, type AstNode } from '#src/source/walk';
import { codeIndex, declarationOf, type CodeFile, type CodeIndex, type Located } from '#src/steps/i18n/code-index';
import { children } from '#src/steps/i18n/key-sources';
import type { App, Finding } from '#src/types';
import type { ModuleResolver } from './module-resolver';
import { hashKey, NOT_STATIC, objectLiteralOf, propertyName, resolvedExpression, staticValue } from './static-values';

// KK 6: one query is written once; the same static key, or the same GraphQL document sent with the same variables, in two query calls is a copy of it.
const QUERY_CALLS = new Set(['useQuery', 'useSuspenseQuery', 'useInfiniteQuery', 'useSuspenseInfiniteQuery', 'useLazyQuery', 'useBackgroundQuery']);
const DOCUMENT_TAGS = new Set(['gql', 'graphql']);
const QUERY_KEY = 'queryKey';
const RELATIVE = /^[./]/;

type Seen = Map<string, string>;

const VARIABLES = 'variables';
const QUERY_FN = 'queryFn';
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
    if (!declaration || !isNode(init)) return null;
    if (isDocument(init)) return { id: `${declaration.file.source.path}:${String(declaration.node.start)}`, name: nameOf(field(declaration.node, 'id')) ?? '' };
    if (init.type !== 'Identifier') return null;
    at = { node: init, file: declaration.file };
  }
  return null;
}

// A place a document is sent from, with the variables sent beside it: `undefined` when none are, null when they cannot be known.
type Sent = { document: Located; variables: Located | 'open' | undefined };

function sentWith(holder: Located, index: CodeIndex): Sent[] {
  const document = DOCUMENT_KEYS.map((key) => optionEntry(holder, key, index)).find((entry) => entry !== null);
  if (!document || document === 'open') return [];
  const variables = optionEntry(holder, VARIABLES, index);
  return [{ document, variables: variables ?? undefined }];
}

// What an argument hands on as the document: itself, or what a transformer wrapped around it takes (`print(DOC)`).
function carried(argument: AstNode): AstNode[] {
  return argument.type === 'CallExpression' ? children(argument, 'arguments').flatMap(carried) : [argument];
}

// The sending call is the outermost one: `request(print(DOC), vars)` sends DOC with `vars`; `print(DOC)` itself sends nothing.
function isInsideCall(node: AstNode, parent: AstNode | undefined): boolean {
  return parent?.type === 'CallExpression' && children(parent, 'arguments').includes(node);
}

// Inside `queryFn`, a call that takes the document: `request(DOC, vars)`, `client.query({ query: DOC, variables })`.
function sentFrom(fn: Located, index: CodeIndex): Sent[] {
  const sent: Sent[] = [];
  walk(fn.node, (node, ancestors) => {
    if (node.type !== 'CallExpression' || isInsideCall(node, ancestors.at(-1))) return;
    const args = children(node, 'arguments');
    args.forEach((argument, position) => {
      const next = args[position + 1];
      const variables = next ? { node: next, file: fn.file } : undefined;
      if (argument.type === 'ObjectExpression') sent.push(...sentWith({ node: argument, file: fn.file }, index));
      else sent.push(...carried(argument).map((document) => ({ document: { node: document, file: fn.file }, variables })));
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
