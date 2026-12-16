import type { ParsedSource } from '#src/source/parse-source';
import { field, isNode, nameOf, walk, type AstNode } from '#src/source/walk';
import type { App, Finding } from '#src/types';

// KK "Migration yok": the schema follows the entities, so a migration file, setting or script is a second source of truth.
const MESSAGE = 'migration yok';
const MIGRATIONS_FOLDER = 'migrations';
const MIGRATION_INTERFACE = 'MigrationInterface';
const MIGRATIONS_KEY = 'migrations';
const SQL_FILE = /\.sql$/i;
// `migration:run`, `migrations:generate` as a script name, or TypeORM's own CLI command inside any script.
const MIGRATION_SCRIPT = /^migrations?(:|$)/;
const MIGRATION_COMMAND = /\bmigration:\w/;
// Keys only a TypeORM data source setting has; a `migrations` entry elsewhere (a data transfer tool's own plan) is not TypeORM's.
const TYPEORM_KEYS = new Set(['entities', 'synchronize', 'migrationsRun', 'migrationsTableName', 'autoLoadEntities', 'subscribers']);

function nodesIn(node: AstNode, key: string): AstNode[] {
  const value = field(node, key);
  return Array.isArray(value) ? value.filter(isNode) : [];
}

function implementsMigration(node: AstNode): boolean {
  return nodesIn(node, 'implements').some((item) => nameOf(field(item, 'expression')) === MIGRATION_INTERFACE);
}

function isFilled(value: unknown): boolean {
  if (!isNode(value)) return false;
  if (value.type === 'ArrayExpression') return nodesIn(value, 'elements').length > 0;
  return value.type !== 'Identifier' || nameOf(value) !== 'undefined';
}

// `migrations: [...]` beside other TypeORM keys: the setting runs or finds migrations.
function isFilledMigrations(node: AstNode): boolean {
  if (node.type !== 'ObjectExpression') return false;
  const properties = nodesIn(node, 'properties');
  const names = properties.map((property) => nameOf(field(property, 'key')));
  const entry = properties.find((property) => nameOf(field(property, 'key')) === MIGRATIONS_KEY);
  return entry !== undefined && isFilled(field(entry, 'value')) && names.some((name) => name !== null && TYPEORM_KEYS.has(name));
}

export function migrationSourceFindings(source: ParsedSource): Finding[] {
  const findings: Finding[] = [];
  if (source.path.split('/').includes(MIGRATIONS_FOLDER)) findings.push({ file: source.path, text: `${MESSAGE}: ${MIGRATIONS_FOLDER} klasöründe kod` });
  walk(source.program, (node) => {
    const at = { file: source.path, ...source.at(node.start) };
    if ((node.type === 'ClassDeclaration' || node.type === 'ClassExpression') && implementsMigration(node))
      findings.push({ ...at, text: `${MESSAGE}: ${MIGRATION_INTERFACE} uygulayan sınıf` });
    if (isFilledMigrations(node)) findings.push({ ...at, text: `${MESSAGE}: TypeORM ayarında dolu ${MIGRATIONS_KEY} alanı` });
  });
  return findings;
}

// The app's SQL files and migration scripts, which no source parse sees.
export function migrationAppFindings(app: App, files: string[]): Finding[] {
  const sql = files.filter((path) => SQL_FILE.test(path)).map((path) => ({ file: path, text: `${MESSAGE}: SQL dosyası` }));
  const scripts = Object.entries(app.scripts)
    .filter(([name, command]) => MIGRATION_SCRIPT.test(name) || MIGRATION_COMMAND.test(command))
    .map(([name]) => ({ file: 'package.json', text: `${MESSAGE}: ${name} betiği` }));
  return [...sql, ...scripts];
}
