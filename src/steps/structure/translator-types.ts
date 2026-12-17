import type { Expression, ParamPattern, Statement, TSSignature, TSType, TSTypeName } from 'oxc-parser';
import { RELATIVE } from '#src/source/known-names';
import type { ParsedSource } from '#src/source/parse-source';
import type { Alias } from '#src/types';
import { candidates, requestPath } from './module-resolver';

const TRANSLATION_TYPE = 'TFunction';
// The packages whose `TFunction` is the translator; the same name from any other package, or from nowhere, is not.
const TRANSLATION_PACKAGES = new Set(['i18next', 'react-i18next', 'next-i18next']);
const EMPTY_TYPES = new Set(['TSUndefinedKeyword', 'TSNullKeyword']);

// Which annotation types name a translation function, for a given file; with `member`, whether that member of the object type does.
export type TranslatorTypes = (source: ParsedSource, type: TSType | undefined, member?: string) => boolean;

type Lookup = { files: Map<string, ParsedSource>; aliases: Alias[]; visited: Set<string> };

function isStringType(type: TSType | undefined): boolean {
  return type?.type === 'TSStringKeyword';
}

// A translator takes a key and gives text: `(key: string, …) => string`, also written as a method `t(key: string): string`.
function isTranslatorSignature(params: ParamPattern[], returned: TSType | undefined): boolean {
  const [first] = params;
  return first?.type === 'Identifier' && isStringType(first.typeAnnotation?.typeAnnotation) && isStringType(returned);
}

function nameOf(node: { type: string; name?: string; value?: unknown }): string {
  if (node.type === 'Identifier') return node.name ?? '';
  return typeof node.value === 'string' ? node.value : '';
}

// A request into the app, relative or through an alias, must land on an app file; anything else names a package.
function isAppRequest(request: string, aliases: Alias[]): boolean {
  return RELATIVE.test(request) || aliases.some((alias) => request.startsWith(alias.prefix));
}

// The app file a request loads, relative or through a tsconfig or package.json alias, the longest alias winning.
function moduleOf(from: string, request: string, lookup: Lookup): ParsedSource | null {
  const target = requestPath(from, request, lookup.aliases);
  if (target === null) return null;
  const path = candidates(target).find((candidate) => lookup.files.has(candidate));
  return path === undefined ? null : (lookup.files.get(path) ?? null);
}

type Declared = { source: ParsedSource; name: string };
// Where a written name leads: the app file that declares it, a package export, or nothing found.
type Resolved = { declared: Declared } | { packageName: string; module: string } | null;

function declarationNode(body: Statement[], name: string): Statement | null {
  for (const statement of body) {
    const declaration = statement.type === 'ExportNamedDeclaration' ? statement.declaration : statement;
    const id = declaration && 'id' in declaration ? declaration.id : null;
    if (declaration && id?.type === 'Identifier' && id.name === name) return declaration;
  }
  return null;
}

// `export { a as b }` and `export { a } from`, which TypeScript prefers to any `export *` whatever their order; a package's export is carried through as it is.
function explicitExport(source: ParsedSource, name: string, lookup: Lookup): Resolved | undefined {
  for (const statement of source.program.body) {
    const specifier = statement.type === 'ExportNamedDeclaration' ? statement.specifiers.find((candidate) => nameOf(candidate.exported) === name) : undefined;
    if (statement.type !== 'ExportNamedDeclaration' || !specifier) continue;
    const local = nameOf(specifier.local);
    return statement.source === null ? resolveName(source, local, lookup) : importedName(source, statement.source.value, local, lookup);
  }
  return undefined;
}

// What `export * from` a package gives is not read; only an i18n package's TFunction is known to be there.
function packageStar(request: string, name: string): Resolved {
  return name === TRANSLATION_TYPE && TRANSLATION_PACKAGES.has(request) ? { packageName: name, module: request } : null;
}

function resolvedKey(resolved: NonNullable<Resolved>): string {
  return 'declared' in resolved ? `${resolved.declared.source.path}#${resolved.declared.name}` : `${resolved.module}#${resolved.packageName}`;
}

// `export * from`: a name only one of them gives; two different ones make it ambiguous, and TypeScript exports neither.
function starExport(source: ParsedSource, name: string, lookup: Lookup): Resolved {
  const found = new Map<string, NonNullable<Resolved>>();
  for (const statement of source.program.body) {
    if (statement.type !== 'ExportAllDeclaration' || statement.exported !== null) continue;
    const request = statement.source.value;
    const target = isAppRequest(request, lookup.aliases) ? moduleOf(source.path, request, lookup) : null;
    const resolved = target ? exported(target, name, lookup) : packageStar(request, name);
    if (resolved) found.set(resolvedKey(resolved), resolved);
  }
  return found.size === 1 ? ([...found.values()][0] ?? null) : null;
}

// What a module exports under a name: its own declaration, then an explicit re-export, then a single star export.
function exported(source: ParsedSource, name: string, lookup: Lookup): Resolved {
  const key = `${source.path}#${name}`;
  if (lookup.visited.has(key)) return null;
  lookup.visited.add(key);
  if (declarationNode(source.program.body, name)) return { declared: { source, name } };
  const explicit = explicitExport(source, name, lookup);
  return explicit === undefined ? starExport(source, name, lookup) : explicit;
}

// What an import from a request names: an app file's export, or a package's; an app request that reaches no file names nothing.
function importedName(source: ParsedSource, request: string, imported: string, lookup: Lookup): Resolved {
  if (!isAppRequest(request, lookup.aliases)) return { packageName: imported, module: request };
  const target = moduleOf(source.path, request, lookup);
  return target ? exported(target, imported, lookup) : null;
}

// A name written in a file: an import is followed to the app file it comes from, or names the package export it is.
function resolveName(source: ParsedSource, name: string, lookup: Lookup): Resolved {
  for (const statement of source.program.body) {
    if (statement.type !== 'ImportDeclaration') continue;
    const specifier = statement.specifiers.find((candidate) => candidate.type === 'ImportSpecifier' && candidate.local.name === name);
    if (specifier?.type === 'ImportSpecifier') return importedName(source, statement.source.value, nameOf(specifier.imported), lookup);
  }
  return declarationNode(source.program.body, name) ? { declared: { source, name } } : null;
}

// `Space.Name`: the left side must be a namespace import, of an app module or a package; a local namespace is not followed.
function resolveQualified(source: ParsedSource, space: string, name: string, lookup: Lookup): Resolved {
  for (const statement of source.program.body) {
    if (statement.type !== 'ImportDeclaration') continue;
    const isSpace = statement.specifiers.some((candidate) => candidate.type === 'ImportNamespaceSpecifier' && candidate.local.name === space);
    if (isSpace) return importedName(source, statement.source.value, name, lookup);
  }
  return null;
}

function resolveTypeName(source: ParsedSource, typeName: TSTypeName, lookup: Lookup): Resolved {
  if (typeName.type === 'Identifier') return resolveName(source, typeName.name, lookup);
  if (typeName.type === 'TSQualifiedName' && typeName.left.type === 'Identifier')
    return resolveQualified(source, typeName.left.name, typeName.right.name, lookup);
  return null;
}

// An i18n package's TFunction is the translator; an app's own declaration is judged by what it declares.
function namesTranslator(source: ParsedSource, typeName: TSTypeName, lookup: Lookup): boolean {
  const resolved = resolveTypeName(source, typeName, lookup);
  if (resolved === null) return false;
  if ('packageName' in resolved) return resolved.packageName === TRANSLATION_TYPE && TRANSLATION_PACKAGES.has(resolved.module);
  // An alias of an alias is followed once, so a cycle simply stops.
  const key = `alias:${resolved.declared.source.path}#${resolved.declared.name}`;
  if (lookup.visited.has(key)) return false;
  lookup.visited.add(key);
  const declaration = declarationNode(resolved.declared.source.program.body, resolved.declared.name);
  return declaration?.type === 'TSTypeAliasDeclaration' && isTranslatorType(resolved.declared.source, declaration.typeAnnotation, lookup);
}

// Each member of a union or intersection follows its own path: what one member already visited (the same barrel) is no cycle for the next.
const branch = (lookup: Lookup): Lookup => ({ ...lookup, visited: new Set(lookup.visited) });

function isTranslatorType(source: ParsedSource, type: TSType, lookup: Lookup): boolean {
  if (type.type === 'TSFunctionType') return isTranslatorSignature(type.params, type.returnType.typeAnnotation);
  // `Translate | undefined`: what is left once nothing is taken out must all be translators.
  if (type.type === 'TSUnionType') {
    const present = type.types.filter((member) => !EMPTY_TYPES.has(member.type));
    return present.length > 0 && present.every((member) => isTranslatorType(source, member, branch(lookup)));
  }
  return type.type === 'TSTypeReference' && namesTranslator(source, type.typeName, lookup);
}

// Whether the members declare that key a translator; null when they do not declare it at all.
function memberIsTranslator(source: ParsedSource, members: TSSignature[], member: string, lookup: Lookup): boolean | null {
  const found = members.find((signature) => 'key' in signature && signature.key.type === 'Identifier' && signature.key.name === member);
  if (found?.type === 'TSPropertySignature') return found.typeAnnotation !== null && isTranslatorType(source, found.typeAnnotation.typeAnnotation, lookup);
  if (found?.type === 'TSMethodSignature') return isTranslatorSignature(found.params, found.returnType?.typeAnnotation);
  return null;
}

// `interface Context extends Base`: a member the interface does not declare comes from what it extends.
function inheritedMember(source: ParsedSource, heritage: Expression[], member: string, lookup: Lookup): boolean {
  return heritage.some((expression) => {
    const resolved = expression.type === 'Identifier' ? resolveName(source, expression.name, lookup) : null;
    return resolved !== null && 'declared' in resolved && declaredMember(resolved.declared, member, lookup);
  });
}

function declaredMember(declared: Declared, member: string, lookup: Lookup): boolean {
  const { source: owner, name } = declared;
  const key = `member:${owner.path}#${name}`;
  if (lookup.visited.has(key)) return false;
  lookup.visited.add(key);
  const declaration = declarationNode(owner.program.body, name);
  if (declaration?.type === 'TSInterfaceDeclaration') {
    const isOwnTranslator = memberIsTranslator(owner, declaration.body.body, member, lookup);
    const heritage = declaration.extends.map((clause) => clause.expression);
    return isOwnTranslator ?? inheritedMember(owner, heritage, member, lookup);
  }
  return declaration?.type === 'TSTypeAliasDeclaration' && hasTranslatorMember(owner, declaration.typeAnnotation, member, lookup);
}

// `{ t }: Context`: the object type, written in place, joined with `&`, or declared as an alias or interface anywhere in the app, gives t's type.
function hasTranslatorMember(source: ParsedSource, type: TSType, member: string, lookup: Lookup): boolean {
  if (type.type === 'TSTypeLiteral') return memberIsTranslator(source, type.members, member, lookup) === true;
  if (type.type === 'TSIntersectionType') return type.types.some((part) => hasTranslatorMember(source, part, member, branch(lookup)));
  const resolved = type.type === 'TSTypeReference' ? resolveTypeName(source, type.typeName, lookup) : null;
  return resolved !== null && 'declared' in resolved && declaredMember(resolved.declared, member, lookup);
}

// Every type alias in the app that names a translator, so a `t` typed with one imported from another file, under any alias or new name, is known too.
export function translatorTypes(sources: ParsedSource[], aliases: Alias[] = []): TranslatorTypes {
  const files = new Map(sources.map((source) => [source.path, source]));
  return (source, type, member) => {
    if (type === undefined) return false;
    const lookup = { files, aliases, visited: new Set<string>() };
    return member === undefined ? isTranslatorType(source, type, lookup) : hasTranslatorMember(source, type, member, lookup);
  };
}
