import { describe, expect, it } from 'vitest';
import { migrationAppFindings } from '#src/steps/structure/migration-scripts';
import { migrationSourceFindings } from '#src/steps/structure/migrations';
import { makeApp, parse } from './fixture';

const textsOf = (lines: string[]): string[] =>
  migrationSourceFindings(parse('src/data-source.ts', lines)).map((finding) => `${String(finding.line)} ${finding.text}`);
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
});
