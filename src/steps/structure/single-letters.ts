import {
  Visitor,
  type BindingIdentifier,
  type CallExpression,
  type Expression,
  type ForStatementInit,
  type ObjectPattern,
  type ParamPattern,
  type TSType,
} from 'oxc-parser';
import { patternBindings, type Binding } from '#src/source/bindings';
import { TRANSLATE_FUNCTION } from '#src/source/known-names';
import type { ParsedSource } from '#src/source/parse-source';
import type { Finding } from '#src/types';
import type { TranslatorTypes } from './translator-types';
import { readUnderscoreBindings } from './underscore-reads';

const SINGLE_LETTER = /^\p{L}$/u;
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

// `({ t }: { t: Translate })` or `({ t }: Context)`: the type of the destructured t key tells whether it is the translator.
function destructuredTranslator(param: ParamPattern, source: ParsedSource, translators: TranslatorTypes): Binding[] {
  if (param.type !== 'ObjectPattern') return [];
  return translators(source, param.typeAnnotation?.typeAnnotation, TRANSLATE_FUNCTION) ? translationKeys(param) : [];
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

type Scan = { bindings: Binding[]; allowed: Set<number> };
// A parameter written with its type, and the function it belongs to, so `const { t } = context` can read `context`'s type.
type TypedParam = { name: string; type: TSType; start: number; end: number };

function typedParams(list: ParamPattern[], range: { start: number; end: number }): TypedParam[] {
  return list.flatMap((param) => {
    const type = param.type === 'Identifier' ? param.typeAnnotation?.typeAnnotation : undefined;
    return param.type === 'Identifier' && type ? [{ name: param.name, type, start: range.start, end: range.end }] : [];
  });
}

// The innermost function parameter of that name around the declaration; visitors enter a function before its body.
function paramType(typed: TypedParam[], name: string, at: number): TSType | undefined {
  const around = typed.filter((param) => param.name === name && param.start <= at && at < param.end);
  return around.reduce<TypedParam | undefined>((inner, param) => (inner && inner.start > param.start ? inner : param), undefined)?.type;
}

function collect(source: ParsedSource, translators: TranslatorTypes): Scan {
  const scan: Scan = { bindings: [], allowed: new Set() };
  const typed: TypedParam[] = [];
  const allow = (bindings: Binding[], names: (name: string) => boolean): void =>
    bindings.filter((binding) => names(binding.name)).forEach((binding) => scan.allowed.add(binding.start));
  const params = (list: ParamPattern[], range: { start: number; end: number }): void => {
    typed.push(...typedParams(list, range));
    scan.bindings.push(...list.flatMap(patternBindings));
    allow(list.filter((param) => isTranslationParam(param, source, translators)).flatMap(patternBindings), (name) => name === TRANSLATE_FUNCTION);
    allow(
      list.flatMap((param) => destructuredTranslator(param, source, translators)),
      (name) => name === TRANSLATE_FUNCTION,
    );
  };
  const named = (id: BindingIdentifier | null, list: ParamPattern[], range: { start: number; end: number }): void => {
    if (id) scan.bindings.push({ name: id.name, start: id.start });
    params(list, range);
  };
  const forHead = (head: ForStatementInit | null): void => {
    if (head?.type === 'VariableDeclaration')
      allow(
        head.declarations.flatMap((declarator) => patternBindings(declarator.id)),
        (name) => SINGLE_LETTER.test(name),
      );
  };
  new Visitor({
    VariableDeclarator(node) {
      const bindings = patternBindings(node.id);
      scan.bindings.push(...bindings);
      const isTyped = node.id.type === 'Identifier' && translators(source, node.id.typeAnnotation?.typeAnnotation);
      if (isTyped || (isTranslation(node.init) && node.id.type === 'Identifier')) allow(bindings, (name) => name === TRANSLATE_FUNCTION);
      if (isTranslation(node.init) && node.id.type === 'ObjectPattern') allow(translationKeys(node.id), (name) => name === TRANSLATE_FUNCTION);
      // `const { t }: Context = value` and `const { t } = context` read the t key's type from the written type.
      const written = node.id.typeAnnotation?.typeAnnotation ?? (node.init?.type === 'Identifier' ? paramType(typed, node.init.name, node.start) : undefined);
      if (node.id.type === 'ObjectPattern' && translators(source, written, TRANSLATE_FUNCTION))
        allow(translationKeys(node.id), (name) => name === TRANSLATE_FUNCTION);
    },
    // R11.8: only a counting loop's variable is a counter; for…of and for…in name an item or a key, which deserves a word.
    ForStatement: (node) => forHead(node.init),
    CallExpression(node) {
      const index = iterationIndex(node);
      if (index) allow(patternBindings(index), (name) => COUNTERS.has(name));
    },
    FunctionDeclaration: (node) => named(node.id, node.params, node),
    FunctionExpression: (node) => named(node.id, node.params, node),
    ArrowFunctionExpression: (node) => params(node.params, node),
    CatchClause: (node) => scan.bindings.push(...patternBindings(node.param)),
    // `import { z } from 'zod'` keeps the library's own name; only a name chosen here (`as`, default, namespace) counts.
    ImportSpecifier(node) {
      if (node.imported.type !== 'Identifier' || node.imported.name !== node.local.name) scan.bindings.push({ name: node.local.name, start: node.local.start });
    },
    ImportDefaultSpecifier: (node) => scan.bindings.push({ name: node.local.name, start: node.local.start }),
    ImportNamespaceSpecifier: (node) => scan.bindings.push({ name: node.local.name, start: node.local.start }),
    TSTypeParameter: (node) => scan.bindings.push({ name: node.name.name, start: node.name.start }),
    TSTypeAliasDeclaration: (node) => scan.bindings.push({ name: node.id.name, start: node.id.start }),
    TSInterfaceDeclaration: (node) => scan.bindings.push({ name: node.id.name, start: node.id.start }),
    TSEnumDeclaration: (node) => scan.bindings.push({ name: node.id.name, start: node.id.start }),
    ClassDeclaration: (node) => named(node.id, [], node),
    ClassExpression: (node) => named(node.id, [], node),
  }).visit(source.program);
  return scan;
}

// `const { t } = useTranslation()` binds the translator; `const { ready: t } = …` binds something else under its letter.
function translationKeys(pattern: ObjectPattern): Binding[] {
  return pattern.properties.flatMap((property) =>
    property.type !== 'RestElement' && !property.computed && property.key.type === 'Identifier' && property.key.name === TRANSLATE_FUNCTION
      ? patternBindings(property.value)
      : [],
  );
}

// A name is how code explains itself; one letter explains nothing outside a loop counter, i18n's t and an unused _.
export function singleLetterFindings(source: ParsedSource, translators: TranslatorTypes): Finding[] {
  const scan = collect(source, translators);
  const readUnderscores = readUnderscoreBindings(source, new Set(scan.bindings.map((binding) => binding.start)));
  return scan.bindings
    .toSorted((first, second) => first.start - second.start)
    .filter((binding) => (SINGLE_LETTER.test(binding.name) && !scan.allowed.has(binding.start)) || readUnderscores.has(binding.start))
    .map((binding) => ({ file: source.path, ...source.at(binding.start), text: `tek harfli ad: ${binding.name}; ne olduğunu söyleyen bir ad ver` }));
}
