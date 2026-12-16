import { MANIFEST_FILE } from '#src/source/known-names';
import type { App, Finding } from '#src/types';
import { MIGRATION_MESSAGE } from './migrations';
import { shellCommands } from './shell-words';

// KK 25 is about the database schema: only an app that talks to a database through one of these can hold DB migrations; a client's own state version step is no migration.
const DATABASE_PACKAGE = /^(typeorm|@nestjs\/typeorm|prisma|@prisma\/client|drizzle-orm|drizzle-kit|sequelize|sequelize-cli|knex|kysely|@mikro-orm\/.+)$/;
const MIGRATIONS_FOLDER = 'migrations';
const SQL_FILE = /\.sql$/i;
const MIGRATION_SCRIPT = /^migrations?(:|$)/;
const ASSIGNMENT = /^\w+=/;
// Words that only start a tool (R10.2), environment wrappers included: `bunx typeorm`, `npm exec -- knex`, `pnpm dlx`, `node ./node_modules/typeorm/cli.js`, `cross-env A=1 prisma`, `dotenv -e .env -- prisma`.
const RUNNERS = new Set([
  'bun',
  'bunx',
  'npx',
  'npm',
  'pnpm',
  'yarn',
  'node',
  'run',
  'exec',
  'dlx',
  'x',
  'ts-node',
  'tsx',
  'env',
  '--',
  'cross-env',
  'cross-env-shell',
  'dotenv',
  'dotenv-cli',
  'env-cmd',
  'with-env',
]);
// Runner and wrapper options that take the next word as their value: `npx -p typeorm typeorm …`, `dotenv -e .env -c dev`, `env-cmd -f .env`.
const VALUE_OPTIONS = new Set(['-p', '--package', '-r', '--require', '-e', '-f', '--file', '-c', '-v']);
// A version a runner fetches the tool at: `prisma@latest`, `@mikro-orm/cli@6`.
const VERSION_SUFFIX = /(?<=.)@[^/@]*$/;
// A shell started on a script of its own: `sh -c 'typeorm migration:run'`.
const SHELLS = new Set(['sh', 'bash', 'zsh']);
const SHELL_SCRIPT = '-c';

// Each tool's own subcommands that make or run migrations.
const MIGRATION_COMMANDS: { tool: RegExp; command: RegExp }[] = [
  { tool: /(^|\/)typeorm[\w-]*(\/cli(\.[cm]?[jt]s)?)?$/, command: /^migration:/ },
  { tool: /^prisma$/, command: /^migrate$/ },
  { tool: /^drizzle-kit$/, command: /^(migrate|generate)$/ },
  { tool: /^knex$/, command: /^migrate:/ },
  { tool: /^sequelize(-cli)?$/, command: /^db:migrate/ },
  { tool: /^(mikro-orm|@mikro-orm\/cli)$/, command: /^migration:/ },
];

// Where the tool starts: past environment settings, package runners and their options.
function toolStart(words: string[]): number {
  let at = 0;
  while (at < words.length) {
    const word = words[at] ?? '';
    if (VALUE_OPTIONS.has(word)) at += 2;
    else if (ASSIGNMENT.test(word) || RUNNERS.has(word) || word.startsWith('-')) at += 1;
    else break;
  }
  return at;
}

function runsMigrations(script: string, depth = 0): boolean {
  return shellCommands(script).some((words) => {
    const start = toolStart(words);
    const tool = words[start]?.replace(VERSION_SUFFIX, '');
    const argument = words[start + 1] ?? '';
    if (tool === undefined) return false;
    if (SHELLS.has(tool) && argument === SHELL_SCRIPT) return depth === 0 && runsMigrations(words[start + 2] ?? '', depth + 1);
    return MIGRATION_COMMANDS.some(({ tool: wanted, command }) => wanted.test(tool) && command.test(argument));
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
    .map(([name]) => ({ file: MANIFEST_FILE, text: `${MIGRATION_MESSAGE}: ${name} betiği` }));
  return [...sql, ...folder, ...scripts];
}
