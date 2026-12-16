import { Visitor, type CallExpression, type Expression, type ForStatementInit, type ForStatementLeft, type ParamPattern } from 'oxc-parser';
import { patternBindings, type Binding } from '#src/source/bindings';
import { TRANSLATE_FUNCTION } from '#src/source/known-names';
import type { ParsedSource } from '#src/source/parse-source';
import type { Finding } from '#src/types';
import type { TranslatorTypes } from './translator-types';

const SINGLE_LETTER = /^\p{L}$/u;
const UNUSED = '_';
const COUNTERS = new Set(['i', 'j']);
const TRANSLATION_HOOKS = new Set(['useT', 'useTranslation', 'getFixedT']);
const TRANSLATION_OBJECTS = new Set(['i18n', 'i18next']);
const ITERATORS = new Set(['map', 'forEach', 'filter', 'reduce', 'some', 'every', 'flatMap', 'find', 'findIndex']);
const REDUCE = 'reduce';
const ARRAY = 'Array';
const FROM = 'from';
const REDUCE_INDEX = 2;

function calleeName(callee: Expression): string {
  if (callee.type === 'Identifier') return callee.name;
  return callee.type === 'MemberExpression' && callee.property.type === 'Identifier' ? callee.property.name : '';
}

// `t` stands for the translation function only when it comes from i18n; anywhere else it is an unexplained letter.
function isTranslation(init: Expression | null): boolean {
  if (!init) return false;
  if (init.type === 'CallExpression') return TRANSLATION_HOOKS.has(calleeName(init.callee));
  if (init.type !== 'MemberExpression' || init.object.type !== 'Identifier' || init.property.type !== 'Identifier') return false;
  return TRANSLATION_OBJECTS.has(init.object.name) && init.property.name === TRANSLATE_FUNCTION;
}

function isTranslationParam(param: ParamPattern, source: ParsedSource, translators: TranslatorTypes): boolean {
  return param.type === 'Identifier' && param.name === TRANSLATE_FUNCTION && translators(source, param.typeAnnotation?.typeAnnotation);
}

function isArrayFrom(callee: Expression): boolean {
  return callee.type === 'MemberExpression' && callee.object.type === 'Identifier' && callee.object.name === ARRAY && calleeName(callee) === FROM;
}

// The position parameter of an array iteration callback (Array.from takes its map callback second, reduce its index third).
function iterationIndex(call: CallExpression): ParamPattern | undefined {
  const isFrom = isArrayFrom(call.callee);
  if (!isFrom && !ITERATORS.has(calleeName(call.callee))) return undefined;
  const callback = call.arguments[isFrom ? 1 : 0];
  if (callback?.type !== 'ArrowFunctionExpression' && callback?.type !== 'FunctionExpression') return undefined;
  return callback.params[calleeName(call.callee) === REDUCE ? REDUCE_INDEX : 1];
}

type Scan = { bindings: Binding[]; allowed: Set<number>; underscoreUses: number };

function collect(source: ParsedSource, translators: TranslatorTypes): Scan {
  const scan: Scan = { bindings: [], allowed: new Set(), underscoreUses: 0 };
  const allow = (bindings: Binding[], names: (name: string) => boolean): void =>
    bindings.filter((binding) => names(binding.name)).forEach((binding) => scan.allowed.add(binding.start));
  const params = (list: ParamPattern[]): void => {
    scan.bindings.push(...list.flatMap(patternBindings));
    allow(list.filter((param) => isTranslationParam(param, source, translators)).flatMap(patternBindings), (name) => name === TRANSLATE_FUNCTION);
  };
  const forHead = (head: ForStatementInit | ForStatementLeft | null): void => {
    if (head?.type === 'VariableDeclaration')
      allow(
        head.declarations.flatMap((declarator) => patternBindings(declarator.id)),
        (name) => SINGLE_LETTER.test(name),
      );
  };
  new Visitor({
    Identifier(node) {
      if (node.name === UNUSED) scan.underscoreUses += 1;
    },
    VariableDeclarator(node) {
      const bindings = patternBindings(node.id);
      scan.bindings.push(...bindings);
      const isTyped = node.id.type === 'Identifier' && translators(source, node.id.typeAnnotation?.typeAnnotation);
      if (isTranslation(node.init) || isTyped) allow(bindings, (name) => name === TRANSLATE_FUNCTION);
    },
    ForStatement: (node) => forHead(node.init),
    ForInStatement: (node) => forHead(node.left),
    ForOfStatement: (node) => forHead(node.left),
    CallExpression(node) {
      const index = iterationIndex(node);
      if (index) allow(patternBindings(index), (name) => COUNTERS.has(name));
    },
    FunctionDeclaration: (node) => params(node.params),
    FunctionExpression: (node) => params(node.params),
    ArrowFunctionExpression: (node) => params(node.params),
    CatchClause: (node) => scan.bindings.push(...patternBindings(node.param)),
    // `import { z } from 'zod'` keeps the library's own name; only a name chosen here (`as`, default, namespace) counts.
    ImportSpecifier(node) {
      if (node.imported.type !== 'Identifier' || node.imported.name !== node.local.name) scan.bindings.push({ name: node.local.name, start: node.local.start });
    },
    ImportDefaultSpecifier: (node) => scan.bindings.push({ name: node.local.name, start: node.local.start }),
    ImportNamespaceSpecifier: (node) => scan.bindings.push({ name: node.local.name, start: node.local.start }),
    TSTypeParameter: (node) => scan.bindings.push({ name: node.name.name, start: node.name.start }),
  }).visit(source.program);
  return scan;
}

// A name is how code explains itself; one letter explains nothing outside a loop counter, i18n's t and an unused _.
export function singleLetterFindings(source: ParsedSource, translators: TranslatorTypes): Finding[] {
  const scan = collect(source, translators);
  const underscoreBindings = scan.bindings.filter((binding) => binding.name === UNUSED).length;
  const isUnderscoreUsed = scan.underscoreUses > underscoreBindings;
  return scan.bindings
    .toSorted((first, second) => first.start - second.start)
    .filter((binding) => (SINGLE_LETTER.test(binding.name) && !scan.allowed.has(binding.start)) || (binding.name === UNUSED && isUnderscoreUsed))
    .map((binding) => ({ file: source.path, line: source.lineOf(binding.start), text: `tek harfli ad: ${binding.name}; ne olduğunu söyleyen bir ad ver` }));
}
