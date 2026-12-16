import { Visitor, type Argument, type Expression } from 'oxc-parser';
import type { ParsedSource } from '#src/source/parse-source';

export type ImportSite = { request: string; start: number };

const MOCK_OBJECTS = new Set(['vi', 'jest']);
const MOCK_METHODS = new Set(['mock', 'doMock', 'unmock', 'doUnmock', 'importActual', 'importMock', 'requireActual', 'requireMock', 'createMockFromModule']);
const REQUIRE = 'require';
const REQUIRE_METHODS = new Set(['resolve']);
const GLOB_METHODS = new Set(['glob', 'globEager']);
const META_OBJECT = 'import';
const GLOB_NEGATION = /^!/;

// A plain string or a template with nothing interpolated is a request the check can read.
function stringOf(node: Argument | Expression | undefined): string | null {
  if (!node) return null;
  if (node.type === 'Literal') return typeof node.value === 'string' ? node.value : null;
  if (node.type !== 'TemplateLiteral' || node.expressions.length > 0) return null;
  return node.quasis[0]?.value.cooked ?? null;
}

function memberName(callee: Expression): { object: string; property: string } | null {
  if (callee.type !== 'MemberExpression' || callee.computed || callee.property.type !== 'Identifier') return null;
  const { object } = callee;
  if (object.type === 'Identifier') return { object: object.name, property: callee.property.name };
  return object.type === 'MetaProperty' ? { object: object.meta.name, property: callee.property.name } : null;
}

// require(), require.resolve(), vi/jest module mocks and the first argument of import.meta.glob all name a module path.
function isModuleCall(callee: Expression): boolean {
  if (callee.type === 'Identifier') return callee.name === REQUIRE;
  const member = memberName(callee);
  if (!member) return false;
  if (member.object === REQUIRE) return REQUIRE_METHODS.has(member.property);
  if (member.object === META_OBJECT) return GLOB_METHODS.has(member.property);
  return MOCK_OBJECTS.has(member.object) && MOCK_METHODS.has(member.property);
}

// import.meta.glob takes one pattern or a list of them, each possibly negated with `!`.
function callRequests(argument: Argument | undefined): string[] {
  if (argument?.type === 'ArrayExpression') return argument.elements.flatMap((element) => stringOf(element ?? undefined) ?? []);
  const request = stringOf(argument);
  return request === null ? [] : [request];
}

function codeSites(source: ParsedSource): ImportSite[] {
  const sites: ImportSite[] = [];
  const add = (request: string | null, start: number): void => {
    if (request !== null) sites.push({ request: request.replace(GLOB_NEGATION, ''), start });
  };
  new Visitor({
    ImportExpression(node) {
      add(stringOf(node.source), node.start);
    },
    CallExpression(node) {
      if (isModuleCall(node.callee)) for (const request of callRequests(node.arguments[0])) add(request, node.start);
    },
    TSImportType(node) {
      add(stringOf(node.source), node.start);
    },
    TSExternalModuleReference(node) {
      add(node.expression.value, node.start);
    },
  }).visit(source.program);
  return sites;
}

// Every place a module path is written: imports, re-exports, dynamic imports, require, test mocks, globs and type imports.
export function importSites(source: ParsedSource): ImportSite[] {
  const imports = source.module.staticImports.map((entry) => ({ request: entry.moduleRequest.value, start: entry.start }));
  const reexports = source.module.staticExports.flatMap((entry) =>
    entry.entries.flatMap((part) => (part.moduleRequest ? [{ request: part.moduleRequest.value, start: entry.start }] : [])),
  );
  const sites = [...imports, ...reexports, ...codeSites(source)].sort((left, right) => left.start - right.start);
  return sites.filter((site, index) => sites.findIndex((other) => other.start === site.start && other.request === site.request) === index);
}
