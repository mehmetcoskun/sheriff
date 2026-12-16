import { describe, expect, it } from 'vitest';
import { unusedStep } from '#src/steps/unused-step';
import { findingsOf, makeApp, makeProject } from './fixture';

const MANIFEST = JSON.stringify({ name: 'x', type: 'module', main: 'src/index.ts' });
const ENTRY = "import { used } from './used';\nconsole.log(used);\nexport const unusedEntry = 1;";
const files = (extra: Record<string, string>): Record<string, string> => ({
  'package.json': MANIFEST,
  'src/index.ts': ENTRY,
  'src/used.ts': 'export const used = 1;',
  ...extra,
});
const UNUSED_ENTRY = { file: 'src/index.ts', line: 3, column: 14, text: 'kullanılmayan export: unusedEntry' };

describe('knip setting (review 8)', () => {
  it('takes a single-string ignore and forces entry exports in every workspace', async () => {
    const config = { ignore: 'src/legacy/**', workspaces: { '.': { includeEntryExports: false } } };
    const dir = await makeProject(files({ 'knip.json': JSON.stringify(config), 'src/legacy/old.ts': 'export const old = 1;' }));
    expect(findingsOf(await unusedStep.run(makeApp(dir), dir))).toEqual([UNUSED_ENTRY]);
  });

  it('fails a setting that switches a kind of finding off', async () => {
    const config = { exclude: ['exports'], rules: { types: 'off' }, include: ['files', 'exports'] };
    const dir = await makeProject(files({ 'knip.json': JSON.stringify(config) }));
    expect(findingsOf(await unusedStep.run(makeApp(dir), dir))).toEqual([
      { file: 'knip.json', text: 'knip ayarı exports denetimini kapatıyor (exclude)' },
      { file: 'knip.json', text: 'knip ayarı yalnız files, exports denetimlerini açıyor (include)' },
      { file: 'knip.json', text: 'knip ayarı types denetimini kapatıyor (rules)' },
    ]);
  });

  it('reads a setting written as code for its real value and lists its dependency exceptions', async () => {
    const code = "export default () => ({ includeEntryExports: false, ignoreDependencies: ['runtime-loaded'] });";
    const dir = await makeProject(files({ 'knip.ts': code }));
    const outcome = await unusedStep.run(makeApp(dir), dir);
    expect(findingsOf(outcome)).toEqual([{ file: 'knip.ts', text: 'knip ayarı includeEntryExports değerini kapatıyor' }]);
    expect(Array.isArray(outcome) || 'reason' in outcome ? [] : outcome.notes.map((note) => note.text)).toEqual([
      'knip ayarı kod biçiminde; sheriff varsayılanları eklenmeden kendi hâliyle çalıştı',
      'knip istisnası (ignoreDependencies): runtime-loaded',
    ]);
  });
});

describe('knip dependency exceptions in workspaces', () => {
  it('lists an ignoreDependencies entry of a workspace with its name', async () => {
    const config = JSON.stringify({ ignoreDependencies: ['top'], workspaces: { '.': { ignoreDependencies: ['runtime-loaded'] } } });
    const dir = await makeProject(files({ 'knip.json': config }));
    const outcome = await unusedStep.run(makeApp(dir), dir);
    expect(Array.isArray(outcome) || 'reason' in outcome ? [] : outcome.notes.map((note) => note.text)).toEqual(
      expect.arrayContaining(['knip istisnası (ignoreDependencies): top', 'knip istisnası (ignoreDependencies, workspace .): runtime-loaded']),
    );
  });
});

describe('unused exports that leave the app (review 8, R6.2)', () => {
  const PUBLISHED = JSON.stringify({
    name: 'x',
    type: 'module',
    dependencies: { '@nestjs/graphql': '1.0.0' },
    exports: { '.': { import: './src/index.ts', types: './src/index.ts' } },
  });
  const INDEX = "import { Kind } from './kind';\nexport const first = Kind.A;\nexport const second = 2;";
  const ENUM = "export enum Kind { A = 'A', B = 'B' }";
  const findingsWith = async (register: string, call = 'register(Kind);'): Promise<string[]> => {
    const dir = await makeProject({ 'package.json': PUBLISHED, 'src/index.ts': INDEX, 'src/kind.ts': `${register}\n${ENUM}\n${call}` });
    return findingsOf(await unusedStep.run(makeApp(dir), dir)).map((finding) => `${finding.file} ${finding.text}`);
  };

  it('excepts files a conditional or string exports field publishes, and members of an enum registered with GraphQL under any name', async () => {
    expect(await findingsWith("import { registerEnumType as register } from '@nestjs/graphql';")).toEqual([]);
    expect(await findingsWith("import * as graphql from '@nestjs/graphql';", "graphql.registerEnumType(Kind, { name: 'Kind' });")).toEqual([]);
  });

  it('does not take a local function named registerEnumType for Nest GraphQL', async () => {
    const local = "import { Int } from '@nestjs/graphql';\nconst registerEnumType = (kind: object): object => [kind, Int];";
    expect(await findingsWith(local, 'registerEnumType(Kind);')).toEqual(['src/kind.ts kullanılmayan enum üyesi: Kind.B']);
  });

  it('follows a const holding registerEnumType or the package namespace back to the import (review 10)', async () => {
    expect(await findingsWith("import { registerEnumType } from '@nestjs/graphql';\nconst reg = registerEnumType;", "reg(Kind, { name: 'Kind' });")).toEqual(
      [],
    );
    expect(
      await findingsWith("import * as graphql from '@nestjs/graphql';\nconst g = graphql;\nconst reg = g.registerEnumType;", "reg(Kind, { name: 'Kind' });"),
    ).toEqual([]);
    const other = "import { Field } from '@nestjs/graphql';\nconst reg = Field;";
    expect(await findingsWith(other, 'reg(Kind);')).toEqual(['src/kind.ts kullanılmayan enum üyesi: Kind.B']);
  });

  it('follows registerEnumType taken out of the package by destructuring (review 11)', async () => {
    const namespace = "import * as graphql from '@nestjs/graphql';\nconst { registerEnumType } = graphql;";
    expect(await findingsWith(namespace, "registerEnumType(Kind, { name: 'Kind' });")).toEqual([]);
    const renamed = "import * as graphql from '@nestjs/graphql';\nconst { registerEnumType: reg } = graphql;";
    expect(await findingsWith(renamed, "reg(Kind, { name: 'Kind' });")).toEqual([]);
    expect(await findingsWith("const { registerEnumType } = require('@nestjs/graphql');", "registerEnumType(Kind, { name: 'Kind' });")).toEqual([]);
    const other = "import * as graphql from '@nestjs/graphql';\nconst { Field: registerEnumType } = graphql;";
    expect(await findingsWith(other, 'registerEnumType(Kind);')).toEqual(['src/kind.ts kullanılmayan enum üyesi: Kind.B']);
    const local =
      "import { Int } from '@nestjs/graphql';\nconst tools = { registerEnumType: (kind: object): object => [kind, Int] };\nconst { registerEnumType } = tools;";
    expect(await findingsWith(local, 'registerEnumType(Kind);')).toEqual(['src/kind.ts kullanılmayan enum üyesi: Kind.B']);
  });
});
