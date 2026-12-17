import { Visitor, type Class, type Decorator, type Expression, type MethodDefinition, type ParamPattern } from 'oxc-parser';
import { patternBindings } from '#src/source/bindings';
import { GRAPHQL_PACKAGE } from '#src/source/known-names';
import type { ParsedSource } from '#src/source/parse-source';
import { bindingOf, isShadowed } from '#src/source/scopes';
import { isValueRead } from '#src/source/value-reads';
import { nameOf, walk, type AstNode } from '#src/source/walk';
import type { Finding } from '#src/types';
import { isPropertyName } from './underscore-reads';

const MAX_PARAMS = 4;
const NEST_PACKAGE = /^@nestjs\//;
const RESOLVER = 'Resolver';
const QUERY = 'Query';
const ARGS = 'Args';
const THIS_PARAM = 'this';
const NAMESPACE = 'NamespaceObject';
const ARGUMENTS = 'arguments';

// Each class and the scopes around it, so a decorator's name is looked up where it is written: a local binding hides the import.
type ClassScopes = Map<number, AstNode[]>;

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
type GraphqlNames = ReturnType<typeof graphqlNames> & { scopes: AstNode[] };

function graphqlExport(decorator: Decorator, graphql: GraphqlNames): string | null {
  const callee = calleeOf(decorator);
  const local = decoratorName(decorator);
  if (isShadowed(local, graphql.scopes)) return null;
  if (callee.type === 'Identifier') return graphql.named.get(callee.name) ?? null;
  const isNamespaced = callee.type === 'MemberExpression' && callee.object.type === 'Identifier' && graphql.namespaces.has(callee.object.name);
  return isNamespaced && callee.property.type === 'Identifier' ? callee.property.name : null;
}

// Nest builds these classes itself and injects every constructor parameter, so the list grows with the dependencies.
function nestConstructorStart(node: Class, nest: Set<string>, scopes: AstNode[]): number | null {
  const isNest = (decorator: Decorator): boolean => nest.has(decoratorName(decorator)) && !isShadowed(decoratorName(decorator), scopes);
  if (!node.decorators.some(isNest)) return null;
  const constructor = node.body.body.find((member) => member.type === 'MethodDefinition' && member.kind === 'constructor');
  return constructor?.type === 'MethodDefinition' ? constructor.value.start : null;
}

// `@Args('name', …)` and nothing else on the parameter: the GraphQL field's argument is named by the API, not by the code.
function isNamedArgs(param: ParamPattern | { decorators?: Decorator[] }, graphql: GraphqlNames): boolean {
  const decorators = 'decorators' in param ? (param.decorators ?? []) : [];
  const [decorator] = decorators;
  if (decorators.length !== 1 || !decorator) return false;
  const { expression } = decorator;
  const [first] = expression.type === 'CallExpression' ? expression.arguments : [];
  return graphqlExport(decorator, graphql) === ARGS && first?.type === 'Literal' && typeof first.value === 'string' && first.value.trim() !== '';
}

// A GraphQL query's arguments are its public API: a `@Query` method of a `@Resolver` class whose every parameter is a named `@Args`.
function graphqlQueryStarts(node: Class, graphql: GraphqlNames): number[] {
  if (!node.decorators.some((decorator) => graphqlExport(decorator, graphql) === RESOLVER)) return [];
  return node.body.body.flatMap((member) => {
    if (member.type !== 'MethodDefinition' || !member.decorators.some((decorator) => graphqlExport(decorator, graphql) === QUERY)) return [];
    return member.value.params.every((param) => isNamedArgs(param, graphql)) ? [member.value.start] : [];
  });
}

function countedParams(params: ParamPattern[]): number {
  return params.filter((param) => !(param.type === 'Identifier' && param.name === THIS_PARAM)).length;
}

// `arguments` belongs to the nearest non-arrow function around it, unless a binding of that name hides it.
function isOwnArguments(fn: AstNode, ancestors: AstNode[]): boolean {
  const owner = ancestors.findLast((ancestor) => ancestor.type === 'FunctionExpression' || ancestor.type === 'FunctionDeclaration');
  return owner === fn && bindingOf(ARGUMENTS, ancestors) === null;
}

// The position after the last parameter the body reads for its value at run time; a tail nobody reads could simply be dropped, and `arguments` reads them all.
function usedPositions(fn: MethodDefinition['value']): number {
  const params = fn.params.filter((param) => !(param.type === 'Identifier' && param.name === THIS_PARAM));
  const own = new Set(params.flatMap(patternBindings).map((binding) => binding.start));
  const read = new Set<string>();
  let isEveryRead = false;
  walk(fn, (node, ancestors) => {
    const name = node.type === 'Identifier' ? nameOf(node) : null;
    if (name === null || own.has(node.start) || isPropertyName(node, ancestors.at(-1)) || !isValueRead(node, ancestors)) return;
    if (name === ARGUMENTS && isOwnArguments(fn, ancestors)) isEveryRead = true;
    if (bindingOf(name, ancestors)?.declaration === fn) read.add(name);
  });
  if (isEveryRead) return params.length;
  const isRead = (param: ParamPattern): boolean => patternBindings(param).some((binding) => read.has(binding.name));
  return params.findLastIndex(isRead) + 1;
}

// Only an instance method with a body whose read parameters reach past the limit; a static method, an overload signature or an unread tail is no contract's doing.
function contractCandidate(member: MethodDefinition): ContractCandidate | null {
  const count = countedParams(member.value.params);
  // A rest parameter would only hide the count, so it never earns the exception.
  const hasRest = member.value.params.some((param) => param.type === 'RestElement');
  const isPlain = !member.static && !member.computed && member.value.body !== null;
  if (count <= MAX_PARAMS || hasRest || !isPlain || member.key.type !== 'Identifier') return null;
  if (usedPositions(member.value) <= MAX_PARAMS) return null;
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

// An overload signature is the same method's contract: it shares the exemption its implementation earned, and only that.
function overloadsOfExempt(node: Class, exempt: Set<number>): number[] {
  const methods = node.body.body.filter((member): member is MethodDefinition => member.type === 'MethodDefinition');
  const keyOf = (member: MethodDefinition): string => `${member.static ? 'static ' : ''}${member.kind}:${nameOf(member.key) ?? ''}`;
  const exemptKeys = new Set(methods.filter((member) => member.value.body !== null && exempt.has(member.value.start)).map(keyOf));
  return methods.filter((member) => member.value.body === null && exemptKeys.has(keyOf(member))).map((member) => member.value.start);
}

function classScopes(source: ParsedSource, isNeeded: boolean): ClassScopes {
  const scopes: ClassScopes = new Map();
  if (!isNeeded) return scopes;
  walk(source.program, (node, ancestors) => {
    if (node.type === 'ClassDeclaration' || node.type === 'ClassExpression') scopes.set(node.start, [...ancestors]);
  });
  return scopes;
}

// `contracts`: function starts whose count a package interface was proven to fix.
export function paramFindings(source: ParsedSource, contracts: Set<number> = new Set()): Finding[] {
  const nest = nestNames(source);
  const imported = graphqlNames(source);
  const scopes = classScopes(source, nest.size + imported.named.size + imported.namespaces.size > 0);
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
    const around = scopes.get(node.start) ?? [];
    const start = nestConstructorStart(node, nest, around);
    if (start !== null) exempt.add(start);
    for (const query of graphqlQueryStarts(node, { ...imported, scopes: around })) exempt.add(query);
    for (const signature of overloadsOfExempt(node, exempt)) exempt.add(signature);
  };
  new Visitor({
    ClassDeclaration: markClass,
    ClassExpression: markClass,
    FunctionDeclaration: check,
    FunctionExpression: check,
    ArrowFunctionExpression: check,
    TSDeclareFunction: check,
    TSEmptyBodyFunctionExpression: check,
  }).visit(source.program);
  return findings;
}
