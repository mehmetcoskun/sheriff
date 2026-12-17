import { Visitor, type Class, type Decorator, type Expression, type MethodDefinition, type ParamPattern } from 'oxc-parser';
import { GRAPHQL_PACKAGE } from '#src/source/known-names';
import type { ParsedSource } from '#src/source/parse-source';
import type { Finding } from '#src/types';

const MAX_PARAMS = 4;
const NEST_PACKAGE = /^@nestjs\//;
const RESOLVER = 'Resolver';
const QUERY = 'Query';
const ARGS = 'Args';
const THIS_PARAM = 'this';
const NAMESPACE = 'NamespaceObject';

// A method over the limit whose class implements an interface: the type checker decides whether a package's member fixes its signature.
export type ContractCandidate = { name: string; start: number; end: number; count: number; functionStart: number };

function nestNames(source: ParsedSource): Set<string> {
  const imports = source.module.staticImports.filter((entry) => NEST_PACKAGE.test(entry.moduleRequest.value));
  return new Set(imports.flatMap((entry) => entry.entries.map((specifier) => specifier.localName.value)));
}

// The local names `@nestjs/graphql` exports are bound to here, under any alias, and the namespaces it is imported as.
function graphqlNames(source: ParsedSource): { named: Map<string, string>; namespaces: Set<string> } {
  const named = new Map<string, string>();
  const namespaces = new Set<string>();
  for (const entry of source.module.staticImports.filter((candidate) => candidate.moduleRequest.value === GRAPHQL_PACKAGE))
    for (const specifier of entry.entries) {
      const kind: string = specifier.importName.kind;
      if (kind === NAMESPACE) namespaces.add(specifier.localName.value);
      else if (specifier.importName.name) named.set(specifier.localName.value, specifier.importName.name);
    }
  return { named, namespaces };
}

function calleeOf(decorator: Decorator): Expression {
  const { expression } = decorator;
  return expression.type === 'CallExpression' ? expression.callee : expression;
}

function decoratorName(decorator: Decorator): string {
  const callee = calleeOf(decorator);
  if (callee.type === 'Identifier') return callee.name;
  // `@nest.Injectable()` through `import * as nest from '@nestjs/common'` is named by its namespace.
  return callee.type === 'MemberExpression' && callee.object.type === 'Identifier' ? callee.object.name : '';
}

// Which `@nestjs/graphql` export a decorator is, through an alias or a namespace; null for anything else, a local decorator of the same name included.
function graphqlExport(decorator: Decorator, graphql: ReturnType<typeof graphqlNames>): string | null {
  const callee = calleeOf(decorator);
  if (callee.type === 'Identifier') return graphql.named.get(callee.name) ?? null;
  const isNamespaced = callee.type === 'MemberExpression' && callee.object.type === 'Identifier' && graphql.namespaces.has(callee.object.name);
  return isNamespaced && callee.property.type === 'Identifier' ? callee.property.name : null;
}

// Nest builds these classes itself and injects every constructor parameter, so the list grows with the dependencies.
function nestConstructorStart(node: Class, nest: Set<string>): number | null {
  if (!node.decorators.some((decorator) => nest.has(decoratorName(decorator)))) return null;
  const constructor = node.body.body.find((member) => member.type === 'MethodDefinition' && member.kind === 'constructor');
  return constructor?.type === 'MethodDefinition' ? constructor.value.start : null;
}

// `@Args('name', …)`: the GraphQL field's argument is named by the API, not by the code.
function isNamedArgs(param: ParamPattern | { decorators?: Decorator[] }, graphql: ReturnType<typeof graphqlNames>): boolean {
  const decorators = 'decorators' in param ? (param.decorators ?? []) : [];
  return decorators.some((decorator) => {
    const { expression } = decorator;
    const [first] = expression.type === 'CallExpression' ? expression.arguments : [];
    return graphqlExport(decorator, graphql) === ARGS && first?.type === 'Literal' && typeof first.value === 'string';
  });
}

// A GraphQL query's arguments are its public API: a `@Query` method of a `@Resolver` class whose every parameter is a named `@Args`.
function graphqlQueryStarts(node: Class, graphql: ReturnType<typeof graphqlNames>): number[] {
  if (!node.decorators.some((decorator) => graphqlExport(decorator, graphql) === RESOLVER)) return [];
  return node.body.body.flatMap((member) => {
    if (member.type !== 'MethodDefinition' || !member.decorators.some((decorator) => graphqlExport(decorator, graphql) === QUERY)) return [];
    return member.value.params.every((param) => isNamedArgs(param, graphql)) ? [member.value.start] : [];
  });
}

function countedParams(params: ParamPattern[]): number {
  return params.filter((param) => !(param.type === 'Identifier' && param.name === THIS_PARAM)).length;
}

function contractCandidate(member: MethodDefinition): ContractCandidate | null {
  const count = countedParams(member.value.params);
  // A rest parameter would only hide the count, so it never earns the exception.
  const hasRest = member.value.params.some((param) => param.type === 'RestElement');
  if (count <= MAX_PARAMS || hasRest || member.computed || member.key.type !== 'Identifier') return null;
  return { name: member.key.name, start: member.key.start, end: member.key.end, count, functionStart: member.value.start };
}

// Over-limit methods of classes that implement something; only the type checker can tell a package's contract from a local one.
export function contractCandidates(source: ParsedSource): ContractCandidate[] {
  const candidates: ContractCandidate[] = [];
  const visit = (node: Class): void => {
    if (!node.implements || node.implements.length === 0) return;
    for (const member of node.body.body) {
      const candidate = member.type === 'MethodDefinition' && member.kind === 'method' ? contractCandidate(member) : null;
      if (candidate) candidates.push(candidate);
    }
  };
  new Visitor({ ClassDeclaration: visit, ClassExpression: visit }).visit(source.program);
  return candidates;
}

// `contracts`: function starts whose count a package interface was proven to fix.
export function paramFindings(source: ParsedSource, contracts: Set<number> = new Set()): Finding[] {
  const nest = nestNames(source);
  const graphql = graphqlNames(source);
  const exempt = new Set<number>(contracts);
  const findings: Finding[] = [];
  const check = (node: { start: number; params: ParamPattern[] }): void => {
    const count = countedParams(node.params);
    if (count <= MAX_PARAMS || exempt.has(node.start)) return;
    findings.push({
      file: source.path,
      ...source.at(node.start),
      text: `fonksiyon ${count} parametre alıyor (en çok ${MAX_PARAMS}); parametreleri bir nesnede topla`,
    });
  };
  const markClass = (node: Class): void => {
    const start = nestConstructorStart(node, nest);
    if (start !== null) exempt.add(start);
    for (const query of graphqlQueryStarts(node, graphql)) exempt.add(query);
  };
  new Visitor({
    ClassDeclaration: markClass,
    ClassExpression: markClass,
    FunctionDeclaration: check,
    FunctionExpression: check,
    ArrowFunctionExpression: check,
    TSDeclareFunction: check,
  }).visit(source.program);
  return findings;
}
