import { MAX_ALIASES } from '#src/source/known-names';
import { bindingOf } from '#src/source/scopes';
import { field, isNode, nameOf, walk, type AstNode, type FieldName } from '#src/source/walk';
import type { CodeFile, CodeIndex, Located } from '#src/steps/i18n/code-index';
import { children } from '#src/steps/i18n/key-sources';
import type { Finding } from '#src/types';
import { NOT_STATIC, objectLiteralOf, propertyName, resolvedExpression, staticValue } from './static-values';

// KK 25 "Migration yok": the schema comes from the entities through `synchronize`, so a migration class or a setting that runs migrations is a second source of truth.
export const MIGRATION_MESSAGE = 'migration yok';
const TYPEORM = 'typeorm';
const NEST_TYPEORM = '@nestjs/typeorm';
const MIGRATION_INTERFACE = 'MigrationInterface';
const DATA_SOURCE = 'DataSource';
// Each settings type with the package that must export it (R10.2): a local `type DataSourceOptions` is not TypeORM's.
const OPTIONS_TYPES = new Map([
  ['DataSourceOptions', TYPEORM],
  ['TypeOrmModuleOptions', NEST_TYPEORM],
]);
const MODULE_SETUPS = new Set(['forRoot', 'forRootAsync']);
const USE_FACTORY = 'useFactory';
const MIGRATIONS_KEY = 'migrations';
const RUN_KEY = 'migrationsRun';
const FUNCTIONS = new Set(['ArrowFunctionExpression', 'FunctionExpression', 'FunctionDeclaration']);
const TYPE_WRAPPERS = new Set(['TSSatisfiesExpression', 'TSAsExpression']);

type Imported = { source: string; imported: string | null };
type Setting = { at: AstNode; object: Located };

function child(node: unknown, key: FieldName): AstNode | null {
  const value = isNode(node) ? field(node, key) : null;
  return isNode(value) ? value : null;
}

// What a name in this file imports and from where, through `const` aliases; `imported` is null for a namespace or default import.
function importOf(name: string, ancestors: AstNode[], depth = 0): Imported | null {
  const binding = depth > MAX_ALIASES ? null : bindingOf(name, ancestors);
  if (!binding) return null;
  if (binding.statement.type !== 'ImportDeclaration') {
    const init = binding.declaration.type === 'VariableDeclarator' ? child(binding.declaration, 'init') : null;
    return init?.type === 'Identifier' ? importOf(nameOf(init) ?? '', binding.scopes, depth + 1) : null;
  }
  const source = field(child(binding.statement, 'source') ?? binding.statement, 'value');
  const imported = binding.declaration.type === 'ImportSpecifier' ? nameOf(field(binding.declaration, 'imported')) : null;
  return typeof source === 'string' ? { source, imported } : null;
}

// A name a package exports, under any import name or through the namespace: `M`, `orm.MigrationInterface`.
function isPackageName(node: AstNode | null, wanted: string, ancestors: AstNode[], from = TYPEORM): boolean {
  if (!node) return false;
  if (node.type === 'Identifier') {
    const found = importOf(nameOf(node) ?? '', ancestors);
    return found?.source === from && found.imported === wanted;
  }
  const object = child(node, 'object') ?? child(node, 'left');
  const property = child(node, 'property') ?? child(node, 'right');
  const namespace = object?.type === 'Identifier' ? importOf(nameOf(object) ?? '', ancestors) : null;
  return namespace?.source === from && namespace.imported === null && nameOf(property) === wanted;
}

function implementsMigration(node: AstNode, ancestors: AstNode[]): boolean {
  return children(node, 'implements').some((item) => isPackageName(child(item, 'expression'), MIGRATION_INTERFACE, ancestors));
}

// The value a setting ends up with, a later entry or spread winning: the entry, `absent` when no entry surely sets it, `unknown` when a spread or key that may set it cannot be read (R10.0: no verdict).
type Entry = Located | 'absent' | 'unknown';

function entryOf(object: Located, name: string, index: CodeIndex, depth = 0): Entry {
  for (const property of children(object.node, 'properties').toReversed()) {
    if (property.type === 'SpreadElement') {
      const spread = depth < MAX_ALIASES ? objectLiteralOf(child(property, 'argument'), object.file, index) : null;
      const found = spread ? entryOf(spread, name, index, depth + 1) : 'unknown';
      if (found !== 'absent') return found;
      continue;
    }
    const key = propertyName(property, object.file, index);
    const value = child(property, 'value');
    if (key === null) return 'unknown';
    if (key === name && value) return { node: value, file: object.file };
  }
  return 'absent';
}

// Proven on: a non-empty list, glob or table of migrations, or `migrationsRun: true`; `[] as const`, `false`, a constant that is `false` and an unknown value are not.
function isOn(value: Entry, index: CodeIndex): boolean {
  if (typeof value === 'string') return false;
  const known = staticValue(value.node, value.file, index);
  if (known !== NOT_STATIC)
    return known === true || (typeof known === 'string' && known.length > 0) || (typeof known === 'object' && known !== null && Object.keys(known).length > 0);
  const written = resolvedExpression(value.node, value.file, index);
  // `[__dirname + '/migrations/*.js']`: the list is not static, yet it is surely not empty.
  return written?.node.type === 'ArrayExpression' && children(written.node, 'elements').some((element) => element.type !== 'SpreadElement');
}

function settingTexts(object: Located, index: CodeIndex): string[] {
  return [
    ...(isOn(entryOf(object, MIGRATIONS_KEY, index), index) ? [`TypeORM ayarında dolu ${MIGRATIONS_KEY} alanı`] : []),
    ...(isOn(entryOf(object, RUN_KEY, index), index) ? [`TypeORM ayarında ${RUN_KEY}`] : []),
  ];
}

// What a factory returns: its expression body, or every `return` of its block outside nested functions.
function returnedValues(factory: Located): AstNode[] {
  const body = child(factory.node, 'body');
  if (!body) return [];
  if (body.type !== 'BlockStatement') return [body];
  const values: AstNode[] = [];
  walk(body, (node, ancestors) => {
    const isNested = ancestors.some((ancestor) => ancestor !== body && FUNCTIONS.has(ancestor.type));
    const argument = node.type === 'ReturnStatement' && !isNested ? child(node, 'argument') : null;
    if (argument) values.push(argument);
  });
  return values;
}

// `TypeOrmModule.forRoot({…})` and `forRootAsync({ useFactory })` from @nestjs/typeorm, the factory read through constants and its `return`s.
function moduleSettings(call: AstNode, ancestors: AstNode[], file: CodeFile, index: CodeIndex): Located[] {
  const callee = child(call, 'callee');
  const object = callee?.type === 'MemberExpression' ? child(callee, 'object') : null;
  const isSetup = MODULE_SETUPS.has(nameOf(child(callee, 'property')) ?? '');
  const module = object?.type === 'Identifier' ? importOf(nameOf(object) ?? '', ancestors) : null;
  if (!isSetup || module?.source !== NEST_TYPEORM) return [];
  const options = objectLiteralOf(children(call, 'arguments')[0], file, index);
  const entry = options ? entryOf(options, USE_FACTORY, index) : 'absent';
  const factory = typeof entry === 'string' ? null : resolvedExpression(entry.node, entry.file, index);
  const returned = factory && FUNCTIONS.has(factory.node.type) ? returnedValues(factory) : [];
  const fromFactory = factory ? returned.map((value) => objectLiteralOf(value, factory.file, index)) : [];
  return [options, ...fromFactory].filter((found): found is Located => found !== null);
}

// The name the package exports a type under: `orm.DataSourceOptions`, or `Options` imported as `DataSourceOptions as Options`.
function exportedName(typeName: AstNode, ancestors: AstNode[]): string | null {
  if (typeName.type === 'TSQualifiedName') return nameOf(child(typeName, 'right'));
  const local = nameOf(typeName);
  return local === null ? null : (importOf(local, ancestors)?.imported ?? local);
}

// A declaration typed with TypeORM's or Nest's settings type, written on the name or with `satisfies` / `as`.
function isTypedSetting(node: AstNode, ancestors: AstNode[]): boolean {
  const init = child(node, 'init');
  const annotation =
    child(child(child(node, 'id'), 'typeAnnotation'), 'typeAnnotation') ?? (init && TYPE_WRAPPERS.has(init.type) ? child(init, 'typeAnnotation') : null);
  const typeName = annotation?.type === 'TSTypeReference' ? child(annotation, 'typeName') : null;
  const written = typeName ? exportedName(typeName, ancestors) : null;
  const from = written === null ? undefined : OPTIONS_TYPES.get(written);
  return from !== undefined && written !== null && isPackageName(typeName, written, ancestors, from);
}

// The setting objects TypeORM reads: `new DataSource(…)`, the Nest module setup and a constant typed with the settings type; each read across files.
function settingsOf(node: AstNode, ancestors: AstNode[], file: CodeFile, index: CodeIndex): Setting[] {
  const objects = (found: (Located | null)[]): Setting[] =>
    found.filter((object): object is Located => object !== null).map((object) => ({ at: node, object }));
  if (node.type === 'NewExpression' && isPackageName(child(node, 'callee'), DATA_SOURCE, ancestors))
    return objects([objectLiteralOf(children(node, 'arguments')[0], file, index)]);
  if (node.type === 'CallExpression') return objects(moduleSettings(node, ancestors, file, index));
  return node.type === 'VariableDeclarator' && isTypedSetting(node, ancestors) ? objects([objectLiteralOf(child(node, 'init'), file, index)]) : [];
}

// R1.13/R10.2: a TypeORM migration class, or a setting that loads or runs migrations, found through what typeorm and @nestjs/typeorm export.
export function migrationCodeFindings(index: CodeIndex): Finding[] {
  const findings: Finding[] = [];
  for (const file of index.files.values()) {
    const { source } = file;
    walk(source.program, (node, ancestors) => {
      const at = { file: source.path, ...source.at(node.start) };
      if ((node.type === 'ClassDeclaration' || node.type === 'ClassExpression') && implementsMigration(node, ancestors))
        findings.push({ ...at, text: `${MIGRATION_MESSAGE}: ${MIGRATION_INTERFACE} uygulayan sınıf` });
      for (const setting of settingsOf(node, ancestors, file, index))
        for (const text of settingTexts(setting.object, index)) findings.push({ ...at, text: `${MIGRATION_MESSAGE}: ${text}` });
    });
  }
  return findings;
}
