import { describe, expect, it } from 'vitest';
import { migrationAppFindings, migrationSourceFindings } from '#src/steps/structure/migrations';
import { makeApp, parse } from './fixture';

const textsOf = (path: string, lines: string[]): string[] =>
  migrationSourceFindings(parse(path, lines)).map((finding) => `${String(finding.line)} ${finding.text}`);

describe('migrations (R1.13, R3.11)', () => {
  it('fails a class implementing MigrationInterface, code in a migrations folder and a filled TypeORM migrations setting', () => {
    const migration = [
      "import type { MigrationInterface } from 'typeorm';",
      'export class AddUsers1700000000000 implements MigrationInterface {',
      '  up(): void {}',
      '}',
    ];
    expect(textsOf('src/db/add-users.ts', migration)).toEqual(['2 migration yok: MigrationInterface uygulayan sınıf']);
    expect(migrationSourceFindings(parse('src/migrations/seed.ts', ['export const a = 1;']))).toEqual([
      { file: 'src/migrations/seed.ts', text: 'migration yok: migrations klasöründe kod' },
    ]);
    const setting = ["export const source = new DataSource({ type: 'postgres', entities: [User], migrations: ['dist/migrations/*.js'] });"];
    expect(textsOf('src/data-source.ts', setting)).toEqual(['1 migration yok: TypeORM ayarında dolu migrations alanı']);
  });

  it('passes an empty migrations setting, a migrations key outside TypeORM and a data transfer tool', () => {
    expect(textsOf('src/data-source.ts', ["export const a = { type: 'postgres', entities: [User], migrations: [] };"])).toEqual([]);
    expect(textsOf('src/plan.ts', ["export const plan = { migrations: ['users', 'orders'], dryRun: true };"])).toEqual([]);
    expect(textsOf('src/migrate-rows.ts', ['export class Migrator {}'])).toEqual([]);
  });

  it('fails SQL files and migration scripts, but not a script that only starts with migrate', () => {
    const app = makeApp('/app', {
      name: 'migrator',
      scripts: { migrate: 'bun src/cli.ts', 'migration:run': 'typeorm migration:run', build: 'tsc && typeorm migration:generate x' },
    });
    expect(migrationAppFindings(app, ['src/cli.ts', 'db/schema.sql'])).toEqual([
      { file: 'db/schema.sql', text: 'migration yok: SQL dosyası' },
      { file: 'package.json', text: 'migration yok: migration:run betiği' },
      { file: 'package.json', text: 'migration yok: build betiği' },
    ]);
  });
});
