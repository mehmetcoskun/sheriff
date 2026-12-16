import { MAX_ALIASES } from '#src/source/known-names';
import type { ParsedSource } from '#src/source/parse-source';
import { bindingOf } from '#src/source/scopes';
import { field, isNode, nameOf, walk, type AstNode } from '#src/source/walk';
import { children, unwrapped } from '#src/steps/i18n/key-sources';
import type { Finding } from '#src/types';

// KK 25 "Migration yok": the schema comes from the entities through `synchronize`, so a migration class or a setting that runs migrations is a second source of truth.
export const MIGRATION_MESSAGE = 'migration yok';
const TYPEORM = 'typeorm';
const NEST_TYPEORM = '@nestjs/typeorm';
const MIGRATION_INTERFACE = 'MigrationInterface';
const DATA_SOURCE = 'DataSource';
const OPTIONS_TYPES = new Set(['DataSourceOptions', 'TypeOrmModuleOptions']);
const MODULE_SETUPS = new Set(['forRoot', 'forRootAsync']);
const USE_FACTORY = 'useFactory';
const MIGRATIONS_KEY = 'migrations';
const RUN_KEY = 'migrationsRun';

type Imported = { source: string; imported: string | null };

function child(node: unknown, key: string): AstNode | null {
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

// A name typeorm exports, under any import name or through the namespace: `M`, `orm.MigrationInterface`.
function isTypeormName(node: AstNode | null, wanted: string, ancestors: AstNode[]): boolean {
  if (!node) return false;
  if (node.type === 'Identifier') {
    const found = importOf(nameOf(node) ?? '', ancestors);
    return found?.source === TYPEORM && found.imported === wanted;
  }
  const object = child(node, 'object') ?? child(node, 'left');
  const property = child(node, 'property') ?? child(node, 'right');
  const namespace = object?.type === 'Identifier' ? importOf(nameOf(object) ?? '', ancestors) : null;
  return namespace?.source === TYPEORM && namespace.imported === null && nameOf(property) === wanted;
}

function implementsMigration(node: AstNode, ancestors: AstNode[]): boolean {
  return children(node, 'implements').some((item) => isTypeormName(child(item, 'expression'), MIGRATION_INTERFACE, ancestors));
}

// The object a setting is written as, through a `const`, parentheses and `as const`; spreads stay for entriesOf to open.
function objectOf(node: AstNode | null | undefined, ancestors: AstNode[], depth = 0): AstNode | null {
  if (!node || depth > MAX_ALIASES) return null;
  const inner = unwrapped(node);
  if (inner.type === 'ObjectExpression') return inner;
  if (inner.type !== 'Identifier') return null;
  const binding = bindingOf(nameOf(inner) ?? '', ancestors);
  const init = binding?.declaration.type === 'VariableDeclarator' ? child(binding.declaration, 'init') : null;
  return binding ? objectOf(init, binding.scopes, depth + 1) : null;
}

// The entries a setting ends up with, spreads of constant objects opened in written order.
function entriesOf(object: AstNode, ancestors: AstNode[], depth = 0): Map<string, AstNode> {
  const entries = new Map<string, AstNode>();
  for (const property of children(object, 'properties')) {
    const spread = property.type === 'SpreadElement' && depth < MAX_ALIASES ? objectOf(child(property, 'argument'), ancestors) : null;
    if (spread) for (const [name, value] of entriesOf(spread, ancestors, depth + 1)) entries.set(name, value);
    const name = property.type === 'Property' ? nameOf(field(property, 'key')) : null;
    const value = child(property, 'value');
    if (name !== null && value) entries.set(name, value);
  }
  return entries;
}

// `[] as const`, `false` and `undefined` leave migrations off.
function isFilled(value: AstNode | undefined): boolean {
  if (!value) return false;
  const inner = unwrapped(value);
  if (inner.type === 'ArrayExpression') return children(inner, 'elements').length > 0;
  if (inner.type === 'Literal') return field(inner, 'value') === true || typeof field(inner, 'value') === 'string';
  return inner.type !== 'Identifier' || nameOf(inner) !== 'undefined';
}

function settingTexts(object: AstNode, ancestors: AstNode[]): string[] {
  const entries = entriesOf(object, ancestors);
  return [
    ...(isFilled(entries.get(MIGRATIONS_KEY)) ? [`TypeORM ayarında dolu ${MIGRATIONS_KEY} alanı`] : []),
    ...(isFilled(entries.get(RUN_KEY)) ? [`TypeORM ayarında ${RUN_KEY}`] : []),
  ];
}

// `TypeOrmModule.forRoot({…})` and `forRootAsync({ useFactory: () => ({…}) })` from @nestjs/typeorm.
function moduleSettings(call: AstNode, ancestors: AstNode[]): AstNode[] {
  const callee = child(call, 'callee');
  const object = callee?.type === 'MemberExpression' ? child(callee, 'object') : null;
  const isSetup = MODULE_SETUPS.has(nameOf(child(callee, 'property')) ?? '');
  const module = object?.type === 'Identifier' ? importOf(nameOf(object) ?? '', ancestors) : null;
  if (!isSetup || module?.source !== NEST_TYPEORM) return [];
  const options = objectOf(children(call, 'arguments')[0], ancestors);
  const factory = options ? entriesOf(options, ancestors).get(USE_FACTORY) : undefined;
  const body = factory?.type === 'ArrowFunctionExpression' ? child(factory, 'body') : null;
  return [options, objectOf(body, factory ? [...ancestors, factory] : ancestors)].filter(isNode);
}

// The setting objects TypeORM reads: `new DataSource({…})`, the Nest module setup and a constant typed `DataSourceOptions`.
function settingsOf(node: AstNode, ancestors: AstNode[]): AstNode[] {
  if (node.type === 'NewExpression')
    return isTypeormName(child(node, 'callee'), DATA_SOURCE, ancestors) ? [objectOf(children(node, 'arguments')[0], ancestors)].filter(isNode) : [];
  if (node.type === 'CallExpression') return moduleSettings(node, ancestors);
  if (node.type !== 'VariableDeclarator') return [];
  const annotation = child(child(child(node, 'id'), 'typeAnnotation'), 'typeAnnotation');
  const typeName = annotation?.type === 'TSTypeReference' ? nameOf(field(annotation, 'typeName')) : null;
  return typeName !== null && OPTIONS_TYPES.has(typeName) ? [objectOf(child(node, 'init'), ancestors)].filter(isNode) : [];
}

// R1.13: a TypeORM migration class, or a setting that loads or runs migrations, found through what typeorm and @nestjs/typeorm export.
export function migrationSourceFindings(source: ParsedSource): Finding[] {
  const findings: Finding[] = [];
  walk(source.program, (node, ancestors) => {
    const at = { file: source.path, ...source.at(node.start) };
    if ((node.type === 'ClassDeclaration' || node.type === 'ClassExpression') && implementsMigration(node, ancestors))
      findings.push({ ...at, text: `${MIGRATION_MESSAGE}: ${MIGRATION_INTERFACE} uygulayan sınıf` });
    for (const setting of settingsOf(node, ancestors))
      for (const text of settingTexts(setting, ancestors)) findings.push({ ...at, text: `${MIGRATION_MESSAGE}: ${text}` });
  });
  return findings;
}
