import { Visitor, type Class, type Decorator, type MethodDefinition, type ParamPattern } from 'oxc-parser';
import type { ParsedSource } from '#src/source/parse-source';
import type { Finding } from '#src/types';

const MAX_PARAMS = 4;
const NEST_PACKAGE = /^@nestjs\//;
const THIS_PARAM = 'this';

// A method over the limit whose class implements an interface: the type checker decides whether a package's member fixes its signature.
export type ContractCandidate = { name: string; start: number; end: number; count: number; functionStart: number };

function nestNames(source: ParsedSource): Set<string> {
  const imports = source.module.staticImports.filter((entry) => NEST_PACKAGE.test(entry.moduleRequest.value));
  return new Set(imports.flatMap((entry) => entry.entries.map((specifier) => specifier.localName.value)));
}

function decoratorName(decorator: Decorator): string {
  const { expression } = decorator;
  const callee = expression.type === 'CallExpression' ? expression.callee : expression;
  if (callee.type === 'Identifier') return callee.name;
  // `@nest.Injectable()` through `import * as nest from '@nestjs/common'` is named by its namespace.
  return callee.type === 'MemberExpression' && callee.object.type === 'Identifier' ? callee.object.name : '';
}

// Nest builds these classes itself and injects every constructor parameter, so the list grows with the dependencies.
function nestConstructorStart(node: Class, nest: Set<string>): number | null {
  if (!node.decorators.some((decorator) => nest.has(decoratorName(decorator)))) return null;
  const constructor = node.body.body.find((member) => member.type === 'MethodDefinition' && member.kind === 'constructor');
  return constructor?.type === 'MethodDefinition' ? constructor.value.start : null;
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
