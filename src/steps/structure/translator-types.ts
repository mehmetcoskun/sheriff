import { dirname, join, normalize } from 'node:path';
import type { ParamPattern, Statement, TSType } from 'oxc-parser';
import { RELATIVE } from '#src/source/known-names';
import type { ParsedSource } from '#src/source/parse-source';

const TRANSLATION_TYPE = 'TFunction';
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

// A name used in a file is a translator type when it is TFunction, or a local or relatively imported alias already known to be one.
function namesTranslator(source: ParsedSource, name: string, known: Set<string>): boolean {
  if (name === TRANSLATION_TYPE || known.has(moduleKey(source.path, name))) return true;
  const imported = importedFrom(source, name);
  return imported !== null && known.has(imported);
}

// Aliases of aliases (`type Other = Translate`) are followed until nothing new is learned, so a cycle simply stops.
function knownTranslators(sources: ParsedSource[]): Set<string> {
  const known = new Set<string>();
  const aliases = sources.flatMap((source) => [...typeAliases(source.program.body)].map(([name, type]) => ({ source, name, type })));
  for (let size = -1; size !== known.size;) {
    size = known.size;
    for (const { source, name, type } of aliases) {
      const referenced = referencedName(type);
      if (isTranslatorShape(type) || (referenced !== null && namesTranslator(source, referenced, known))) known.add(moduleKey(source.path, name));
    }
  }
  return known;
}

// Every type alias in the app that names a translator, so a `t` typed with one imported from another file is known too.
export function translatorTypes(sources: ParsedSource[]): TranslatorTypes {
  const known = knownTranslators(sources);
  return (source, type) => {
    if (!type) return false;
    if (isTranslatorShape(type)) return true;
    const name = referencedName(type);
    return name !== null && namesTranslator(source, name, known);
  };
}
