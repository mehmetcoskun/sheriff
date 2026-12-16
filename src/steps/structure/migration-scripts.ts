import type { App, Finding } from '#src/types';
import { MIGRATION_MESSAGE } from './migrations';

// KK 25 is about the database schema: only an app that talks to a database through one of these can hold DB migrations; a client's own state version step is no migration.
const DATABASE_PACKAGE = /^(typeorm|@nestjs\/typeorm|prisma|@prisma\/client|drizzle-orm|drizzle-kit|sequelize|sequelize-cli|knex|kysely|@mikro-orm\/.+)$/;
const MIGRATIONS_FOLDER = 'migrations';
const SQL_FILE = /\.sql$/i;
const MIGRATION_SCRIPT = /^migrations?(:|$)/;
// One shell command at a time: `a && b`, `a; b`, `a | b`.
const COMMAND_SEPARATOR = /&&|\|\||[;|]/;
const ASSIGNMENT = /^\w+=/;
// Words that only start a tool: `bunx typeorm`, `npx prisma`, `bun run knex`, `node ./node_modules/typeorm/cli.js`.
const RUNNERS = new Set(['bun', 'bunx', 'npx', 'pnpm', 'yarn', 'node', 'run', 'exec', 'dlx', 'x', 'ts-node', 'tsx']);
// Each tool's own subcommands that make or run migrations.
const MIGRATION_COMMANDS: { tool: RegExp; command: RegExp }[] = [
  { tool: /(^|\/)typeorm[\w-]*(\/cli(\.[cm]?[jt]s)?)?$/, command: /^migration:/ },
  { tool: /^prisma$/, command: /^migrate$/ },
  { tool: /^drizzle-kit$/, command: /^(migrate|generate)$/ },
  { tool: /^knex$/, command: /^migrate:/ },
  { tool: /^sequelize(-cli)?$/, command: /^db:migrate/ },
  { tool: /^mikro-orm$/, command: /^migration:/ },
];

// The tool a command runs and its first argument, past environment settings and package runners.
function toolCall(command: string): { tool: string; argument: string } | null {
  const words = command
    .trim()
    .split(/\s+/)
    .filter((word) => !ASSIGNMENT.test(word));
  const start = words.findIndex((word) => !RUNNERS.has(word) && !word.startsWith('-'));
  const tool = start === -1 ? undefined : words[start];
  return tool === undefined ? null : { tool, argument: words[start + 1] ?? '' };
}

function runsMigrations(script: string): boolean {
  return script.split(COMMAND_SEPARATOR).some((command) => {
    const call = toolCall(command);
    return call !== null && MIGRATION_COMMANDS.some(({ tool, command: wanted }) => tool.test(call.tool) && wanted.test(call.argument));
  });
}

// R1.13/R3.11/R9.2: SQL files anywhere, and in a database app the files of a `migrations` folder (the app root's included) and scripts named for or running a migration tool.
export function migrationAppFindings(app: App, files: string[]): Finding[] {
  const sql = files.filter((path) => SQL_FILE.test(path)).map((path) => ({ file: path, text: `${MIGRATION_MESSAGE}: SQL dosyası` }));
  if (!app.dependencies.some((name) => DATABASE_PACKAGE.test(name))) return sql;
  const folder = files
    .filter((path) => !SQL_FILE.test(path) && path.split('/').slice(0, -1).includes(MIGRATIONS_FOLDER))
    .map((path) => ({ file: path, text: `${MIGRATION_MESSAGE}: ${MIGRATIONS_FOLDER} klasöründe dosya` }));
  const scripts = Object.entries(app.scripts)
    .filter(([name, command]) => MIGRATION_SCRIPT.test(name) || runsMigrations(command))
    .map(([name]) => ({ file: 'package.json', text: `${MIGRATION_MESSAGE}: ${name} betiği` }));
  return [...sql, ...folder, ...scripts];
}
