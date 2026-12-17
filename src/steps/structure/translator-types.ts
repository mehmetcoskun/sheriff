import { dirname, join, normalize } from 'node:path';
import type { ParamPattern, Statement, TSSignature, TSType } from 'oxc-parser';
import { RELATIVE } from '#src/source/known-names';
import type { ParsedSource } from '#src/source/parse-source';
import type { Alias } from '#src/types';
import { candidates } from './module-resolver';

const TRANSLATION_TYPE = 'TFunction';

// Which annotation types name a translation function, for a given file; with `member`, whether that member of the object type does.
export type TranslatorTypes = (source: ParsedSource, type: TSType | undefined, member?: string) => boolean;

type Lookup = { files: Map<string, ParsedSource>; aliases: Alias[]; visited: Set<string> };

function firstParamIsString(params: ParamPattern[]): boolean {
  const [first] = params;
  return first?.type === 'Identifier' && first.typeAnnotation?.typeAnnotation.type === 'TSStringKeyword';
}

// A translator takes a key and gives text: `(key: string, …) => string`.
function isTranslatorShape(type: TSType): boolean {
  return type.type === 'TSFunctionType' && firstParamIsString(type.params) && type.returnType.typeAnnotation.type === 'TSStringKeyword';
}

function referencedName(type: TSType | undefined): string | null {
  if (type?.type !== 'TSTypeReference') return null;
  if (type.typeName.type === 'Identifier') return type.typeName.name;
  return type.typeName.type === 'TSQualifiedName' ? type.typeName.right.name : null;
}

function nameOf(node: { type: string; name?: string; value?: unknown }): string {
  if (node.type === 'Identifier') return node.name ?? '';
  return typeof node.value === 'string' ? node.value : '';
}

function requestTarget(from: string, request: string, aliases: Alias[]): string | null {
  if (RELATIVE.test(request)) return normalize(join(dirname(from), request));
  const alias = aliases.find((candidate) => request.startsWith(candidate.prefix));
  return alias ? join(alias.target, request.slice(alias.prefix.length)) : null;
}

// The app file a request loads, relative or through a tsconfig or package.json alias; null for a package.
function moduleOf(from: string, request: string, lookup: Lookup): ParsedSource | null {
  const target = requestTarget(from, request, lookup.aliases);
  if (target === null) return null;
  const path = candidates(target).find((candidate) => lookup.files.has(candidate));
  return path === undefined ? null : (lookup.files.get(path) ?? null);
}

type Declared = { source: ParsedSource; name: string };
// Where a written name leads: the app file that declares it, a package export, or nothing found.
type Resolved = { declared: Declared } | { packageName: string } | null;

function declarationNode(body: Statement[], name: string): Statement | null {
  for (const statement of body) {
    const declaration = statement.type === 'ExportNamedDeclaration' ? statement.declaration : statement;
    const id = declaration && 'id' in declaration ? declaration.id : null;
    if (declaration && id?.type === 'Identifier' && id.name === name) return declaration;
  }
  return null;
}

// What a module exports under a name, followed through `export { a as b }`, `export … from` and `export * from`.
function exported(source: ParsedSource, name: string, lookup: Lookup): Declared | null {
  const key = `${source.path}#${name}`;
  if (lookup.visited.has(key)) return null;
  lookup.visited.add(key);
  if (declarationNode(source.program.body, name)) return { source, name };
  for (const statement of source.program.body) {
    if (statement.type === 'ExportAllDeclaration' && statement.exported === null) {
      const target = moduleOf(source.path, statement.source.value, lookup);
      const found = target ? exported(target, name, lookup) : null;
      if (found) return found;
    }
    const specifier = statement.type === 'ExportNamedDeclaration' ? statement.specifiers.find((candidate) => nameOf(candidate.exported) === name) : undefined;
    if (statement.type !== 'ExportNamedDeclaration' || !specifier) continue;
    const local = nameOf(specifier.local);
    if (statement.source === null) {
      const resolved = resolveName(source, local, lookup);
      return resolved && 'declared' in resolved ? resolved.declared : null;
    }
    const target = moduleOf(source.path, statement.source.value, lookup);
    return target ? exported(target, local, lookup) : null;
  }
  return null;
}

// A name written in a file: an import is followed to the app file it comes from, or names the package export it is.
function resolveName(source: ParsedSource, name: string, lookup: Lookup): Resolved {
  for (const statement of source.program.body) {
    if (statement.type !== 'ImportDeclaration') continue;
    const specifier = statement.specifiers.find((candidate) => candidate.type === 'ImportSpecifier' && candidate.local.name === name);
    if (specifier?.type !== 'ImportSpecifier') continue;
    const imported = nameOf(specifier.imported);
    const target = moduleOf(source.path, statement.source.value, lookup);
    if (target) {
      const declared = exported(target, imported, lookup);
      return declared ? { declared } : null;
    }
    return RELATIVE.test(statement.source.value) ? null : { packageName: imported };
  }
  return declarationNode(source.program.body, name) ? { declared: { source, name } } : null;
}

// A package's TFunction, or the global one, is the translator; an app's own declaration is judged by what it declares.
function namesTranslator(source: ParsedSource, name: string, lookup: Lookup): boolean {
  const resolved = resolveName(source, name, lookup);
  if (resolved === null) return name === TRANSLATION_TYPE && declarationNode(source.program.body, name) === null;
  if ('packageName' in resolved) return resolved.packageName === TRANSLATION_TYPE;
  // An alias of an alias is followed once, so a cycle simply stops.
  const key = `alias:${resolved.declared.source.path}#${resolved.declared.name}`;
  if (lookup.visited.has(key)) return false;
  lookup.visited.add(key);
  const declaration = declarationNode(resolved.declared.source.program.body, resolved.declared.name);
  return declaration?.type === 'TSTypeAliasDeclaration' && isTranslatorType(resolved.declared.source, declaration.typeAnnotation, lookup);
}

function isTranslatorType(source: ParsedSource, type: TSType, lookup: Lookup): boolean {
  if (isTranslatorShape(type)) return true;
  const name = referencedName(type);
  return name !== null && namesTranslator(source, name, lookup);
}

function memberType(members: TSSignature[], member: string): TSType | undefined {
  const found = members.find((signature) => signature.type === 'TSPropertySignature' && signature.key.type === 'Identifier' && signature.key.name === member);
  return found?.type === 'TSPropertySignature' ? found.typeAnnotation?.typeAnnotation : undefined;
}

// `{ t }: Context`: the object type, written in place or declared as an alias or interface anywhere in the app, gives t's type.
function hasTranslatorMember(source: ParsedSource, type: TSType, member: string, lookup: Lookup): boolean {
  if (type.type === 'TSTypeLiteral') {
    const found = memberType(type.members, member);
    return found !== undefined && isTranslatorType(source, found, lookup);
  }
  const name = referencedName(type);
  const resolved = name === null ? null : resolveName(source, name, lookup);
  if (!resolved || !('declared' in resolved)) return false;
  const { source: owner, name: declaredName } = resolved.declared;
  const key = `member:${owner.path}#${declaredName}`;
  if (lookup.visited.has(key)) return false;
  lookup.visited.add(key);
  const declaration = declarationNode(owner.program.body, declaredName);
  if (declaration?.type === 'TSInterfaceDeclaration') {
    const found = memberType(declaration.body.body, member);
    return found !== undefined && isTranslatorType(owner, found, lookup);
  }
  return declaration?.type === 'TSTypeAliasDeclaration' && hasTranslatorMember(owner, declaration.typeAnnotation, member, lookup);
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
