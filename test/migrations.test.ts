import { describe, expect, it } from 'vitest';
import { migrationAppFindings } from '#src/steps/structure/migration-scripts';
import { migrationCodeFindings } from '#src/steps/structure/migrations';
import { indexOf, makeApp } from './fixture';

const filesOf = (files: Record<string, string[]>): string[] =>
  migrationCodeFindings(indexOf(files)).map((finding) => `${finding.file}:${String(finding.line)} ${finding.text}`);
const textsOf = (lines: string[]): string[] => filesOf({ 'src/data-source.ts': lines }).map((text) => text.replace('src/data-source.ts:', ''));
const ORM = "import { DataSource } from 'typeorm';";

describe('migrations in code (R1.13, R9.2)', () => {
  it('fails a class implementing MigrationInterface under any import name or through the namespace', () => {
    expect(textsOf(["import type { MigrationInterface as M } from 'typeorm';", 'export class X implements M {}'])).toEqual([
      '2 migration yok: MigrationInterface uygulayan sınıf',
    ]);
    expect(textsOf(["import * as orm from 'typeorm';", 'export class X implements orm.MigrationInterface {}'])).toEqual([
      '2 migration yok: MigrationInterface uygulayan sınıf',
    ]);
    expect(textsOf(['interface MigrationInterface { up(): void }', 'export class X implements MigrationInterface { up(): void {} }'])).toEqual([]);
  });

  it('fails a DataSource, Nest module or typed setting that loads or runs migrations, through spreads and constants', () => {
    expect(textsOf([ORM, "export const source = new DataSource({ type: 'postgres', migrations: [Init] });"])).toEqual([
      '2 migration yok: TypeORM ayarında dolu migrations alanı',
    ]);
    expect(
      textsOf([ORM, "const base = { migrations: ['dist/migrations/*.js'] };", "export const source = new DataSource({ type: 'postgres', ...base });"]),
    ).toEqual(['3 migration yok: TypeORM ayarında dolu migrations alanı']);
    const nest = [
      "import { TypeOrmModule } from '@nestjs/typeorm';",
      'export const db = TypeOrmModule.forRootAsync({ useFactory: () => ({ synchronize: false, migrationsRun: true }) });',
    ];
    expect(textsOf(nest)).toEqual(['2 migration yok: TypeORM ayarında migrationsRun']);
    const typed = [
      "import type { DataSourceOptions } from 'typeorm';",
      "export const options: DataSourceOptions = { type: 'postgres', migrations: ['m/*.js'] };",
    ];
    expect(textsOf(typed)).toEqual(['2 migration yok: TypeORM ayarında dolu migrations alanı']);
  });

  it('passes empty or switched-off migrations and a migrations key outside TypeORM', () => {
    expect(textsOf([ORM, 'export const source = new DataSource({ entities: [], migrations: [] as const, migrationsRun: false });'])).toEqual([]);
    expect(textsOf(["export const transfer = { subscribers: [], migrations: ['move'] };"])).toEqual([]);
  });
});

describe('migration settings followed across files and values (R10.0, R10.2, review 12)', () => {
  const NEST = "import { TypeOrmModule } from '@nestjs/typeorm';";

  it('reads a factory that returns from a block, and passes one whose return cannot be followed', () => {
    const block = [
      NEST,
      'export const db = TypeOrmModule.forRootAsync({ useFactory: () => {',
      '  const run = true;',
      '  return { migrationsRun: run };',
      '} });',
    ];
    expect(textsOf(block)).toEqual(['2 migration yok: TypeORM ayarında migrationsRun']);
    const nested = [
      NEST,
      'export const db = TypeOrmModule.forRootAsync({ useFactory: (config: Config) => {',
      '  const read = () => { return { migrationsRun: true }; };',
      '  return config.get(read);',
      '} });',
    ];
    expect(textsOf(nested)).toEqual([]);
  });

  it('gives no verdict when a later spread that cannot be read may override the setting, even through a constant', () => {
    const nested = [ORM, 'const override = { ...loadSettings() };', 'export const source = new DataSource({ migrationsRun: true, ...override });'];
    expect(textsOf(nested)).toEqual([]);
    const closed = [ORM, "const override = { type: 'postgres' };", 'export const source = new DataSource({ migrationsRun: true, ...override });'];
    expect(textsOf(closed)).toEqual(['3 migration yok: TypeORM ayarında migrationsRun']);
  });

  it('follows a setting imported from another file', () => {
    const files = {
      'src/settings.ts': ["export const settings = { type: 'postgres', migrations: ['dist/migrations/*.js'] };"],
      'src/data-source.ts': [ORM, "import { settings } from './settings';", 'export const source = new DataSource(settings);'],
    };
    expect(filesOf(files)).toEqual(['src/data-source.ts:3 migration yok: TypeORM ayarında dolu migrations alanı']);
  });

  it('reads a value through its constant: false and an empty list are off, a written-to value is not proven', () => {
    expect(
      textsOf([
        ORM,
        'const off = false;',
        'const empty = [];',
        "export const source = new DataSource({ type: 'postgres', migrationsRun: off, migrations: empty });",
      ]),
    ).toEqual([]);
    expect(textsOf([ORM, 'const on = true;', "export const source = new DataSource({ type: 'postgres', migrationsRun: on });"])).toEqual([
      '3 migration yok: TypeORM ayarında migrationsRun',
    ]);
    expect(
      textsOf([ORM, 'let on = true;', 'export const off = () => { on = false; };', 'export const source = new DataSource({ migrationsRun: on });']),
    ).toEqual([]);
    expect(textsOf([ORM, "export const source = new DataSource({ migrations: [__dirname + '/migrations/*.js'] });"])).toEqual([
      '2 migration yok: TypeORM ayarında dolu migrations alanı',
    ]);
  });

  it('takes the settings type only from TypeORM or Nest, written on the name, with satisfies or through the namespace', () => {
    expect(textsOf(['type DataSourceOptions = { migrations: string[] };', "export const options: DataSourceOptions = { migrations: ['m/*.js'] };"])).toEqual(
      [],
    );
    expect(
      textsOf(["import type { DataSourceOptions } from 'typeorm';", "export const options = { migrations: ['m/*.js'] } satisfies DataSourceOptions;"]),
    ).toEqual(['2 migration yok: TypeORM ayarında dolu migrations alanı']);
    expect(textsOf(["import type * as orm from 'typeorm';", "export const options: orm.DataSourceOptions = { migrations: ['m/*.js'] };"])).toEqual([
      '2 migration yok: TypeORM ayarında dolu migrations alanı',
    ]);
  });

  it('reads the settings type under an import alias, and a factory declared as a named function (review 13)', () => {
    const aliased = ["import type { DataSourceOptions as Options } from 'typeorm';", "export const options: Options = { migrations: ['m/*.js'] };"];
    expect(textsOf(aliased)).toEqual(['2 migration yok: TypeORM ayarında dolu migrations alanı']);
    const named = [
      "import { TypeOrmModule } from '@nestjs/typeorm';",
      'function settings() {',
      '  return { synchronize: false, migrationsRun: true };',
      '}',
      'export const db = TypeOrmModule.forRootAsync({ useFactory: settings });',
    ];
    expect(textsOf(named)).toEqual(['5 migration yok: TypeORM ayarında migrationsRun']);
    expect(textsOf([...named, 'export const reset = () => { settings = () => ({}); };'])).toEqual([]);
  });
});

describe('migration files and scripts (R3.11, R9.2)', () => {
  const database = { dependencies: ['typeorm'] };

  it('fails files of a migrations folder, the app root’s included, and SQL files in a database app', () => {
    const app = makeApp('/app', database);
    expect(migrationAppFindings(app, ['migrations/1.ts', 'src/db/migrations/2.ts', 'db/schema.sql', 'src/migrations.ts'])).toEqual([
      { file: 'db/schema.sql', text: 'migration yok: SQL dosyası' },
      { file: 'migrations/1.ts', text: 'migration yok: migrations klasöründe dosya' },
      { file: 'src/db/migrations/2.ts', text: 'migration yok: migrations klasöründe dosya' },
    ]);
  });

  it('leaves a client’s state migrations alone, but not its SQL files', () => {
    const app = makeApp('/app', { dependencies: ['react', 'zustand'], scripts: { 'migration:demo': 'node x.js' } });
    expect(migrationAppFindings(app, ['src/store/migrations/version-two.ts', 'seed.sql'])).toEqual([{ file: 'seed.sql', text: 'migration yok: SQL dosyası' }]);
  });

  it('fails scripts named for migrations or running a migration tool, not other text that mentions one', () => {
    const scripts = {
      migrate: 'bun src/cli.ts',
      'migration:run': 'typeorm migration:run',
      build: 'tsc && bunx typeorm-ts-node-commonjs migration:generate x',
      deploy: 'DATABASE_URL=x npx prisma migrate deploy',
      knex: 'knex migrate:latest',
      drizzle: 'drizzle-kit generate',
      cli: 'node ./node_modules/typeorm/cli.js migration:show',
      test: 'echo migration:demo && vitest',
      seed: 'bun run prisma db seed',
    };
    expect(migrationAppFindings(makeApp('/app', { ...database, name: 'api', scripts }), []).map((finding) => finding.text)).toEqual([
      'migration yok: migration:run betiği',
      'migration yok: build betiği',
      'migration yok: deploy betiği',
      'migration yok: knex betiği',
      'migration yok: drizzle betiği',
      'migration yok: cli betiği',
    ]);
  });

  it('reads scripts as the shell does: quotes, escapes, every runner, a shell started on a script (R10.2)', () => {
    const scripts = {
      a: 'npm exec -- typeorm migration:run',
      b: 'bun x typeorm migration:run',
      c: 'pnpm dlx prisma migrate deploy',
      d: 'yarn dlx knex migrate:latest',
      e: 'npx -p typeorm typeorm migration:run',
      f: "sh -c 'tsc; typeorm migration:run'",
      g: 'echo "help; typeorm migration:run here"',
      h: "echo 'a && knex migrate:latest'",
      i: 'echo help\\; typeorm migration:run',
      j: 'tsc;typeorm migration:show',
    };
    expect(migrationAppFindings(makeApp('/app', { ...database, name: 'api', scripts }), []).map((finding) => finding.text)).toEqual(
      ['a', 'b', 'c', 'd', 'e', 'f', 'j'].map((name) => `migration yok: ${name} betiği`),
    );
  });

  it('reads a tool fetched at a version and one started by an environment wrapper (review 13)', () => {
    const scripts = {
      a: 'npx prisma@latest migrate deploy',
      b: 'bunx @mikro-orm/cli@6 migration:up',
      c: 'cross-env NODE_ENV=test prisma migrate deploy',
      d: 'dotenv -e .env.test -- prisma migrate deploy',
      e: 'dotenv-cli -c dev -v KEY=1 -- knex migrate:latest',
      f: 'env-cmd -f .env.prod typeorm migration:run',
      g: 'with-env typeorm migration:run',
      h: 'npx prisma@latest generate',
      i: 'cross-env NODE_ENV=test vitest',
    };
    expect(migrationAppFindings(makeApp('/app', { ...database, name: 'api', scripts }), []).map((finding) => finding.text)).toEqual(
      ['a', 'b', 'c', 'd', 'e', 'f', 'g'].map((name) => `migration yok: ${name} betiği`),
    );
  });
});
