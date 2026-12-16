import { dirname, join, normalize } from 'node:path';
import type { ParamPattern, Statement, TSType } from 'oxc-parser';
import type { ParsedSource } from '#src/source/parse-source';

const TRANSLATION_TYPE = 'TFunction';
const RELATIVE = /^\.\.?\//;
const SCRIPT_EXTENSION = /\.[cm]?[jt]sx?$/;

// Which annotation types name a translation function, for a given file.
export type TranslatorTypes = (source: ParsedSource, type: TSType | undefined) => boolean;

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

function typeAliases(body: Statement[]): Map<string, TSType> {
  const aliases = new Map<string, TSType>();
  for (const statement of body) {
    const declaration = statement.type === 'ExportNamedDeclaration' ? statement.declaration : statement;
    if (declaration?.type === 'TSTypeAliasDeclaration') aliases.set(declaration.id.name, declaration.typeAnnotation);
  }
  return aliases;
}

const moduleKey = (path: string, name: string): string => `${path.replace(SCRIPT_EXTENSION, '')}#${name}`;

// Where an imported name comes from, when the import is a relative path inside the app.
function importedFrom(source: ParsedSource, name: string): string | null {
  for (const statement of source.program.body) {
    if (statement.type !== 'ImportDeclaration' || !RELATIVE.test(statement.source.value)) continue;
    const specifier = statement.specifiers.find((candidate) => candidate.type === 'ImportSpecifier' && candidate.local.name === name);
    if (specifier?.type === 'ImportSpecifier' && specifier.imported.type === 'Identifier')
      return moduleKey(normalize(join(dirname(source.path), statement.source.value)), specifier.imported.name);
  }
  return null;
}

// Every type alias in the app that has the translator shape, so a `t` typed with one imported from another file is known too.
export function translatorTypes(sources: ParsedSource[]): TranslatorTypes {
  const known = new Set<string>();
  for (const source of sources) {
    for (const [name, type] of typeAliases(source.program.body)) if (isTranslatorShape(type)) known.add(moduleKey(source.path, name));
  }
  return (source, type) => {
    if (!type) return false;
    if (isTranslatorShape(type)) return true;
    const name = referencedName(type);
    if (name === null) return false;
    if (name === TRANSLATION_TYPE || known.has(moduleKey(source.path, name))) return true;
    const imported = importedFrom(source, name);
    return imported !== null && known.has(imported);
  };
}
