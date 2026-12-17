import { mkdir, symlink } from 'node:fs/promises';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { discoverApps } from '#src/apps/discover-apps';
import { projectFiles } from '#src/source/project-files';
import { runCommand } from '#src/source/run-command';
import { CLI, makeProject, writeProfile } from './fixture';

const SHERIFF_MODULES = join(import.meta.dirname, '..', 'node_modules');
// Every file breaks a lint rule and the format, so each tool names exactly the files it reads.
const BROKEN = 'debugger;\nexport const  value=1;\n';
const REPORTED = /([\w./-]+\.ts)/g;
const byText = (first: string, second: string): number => first.localeCompare(second);

async function parity(ignore: string[], files: string[]) {
  const root = await makeProject({
    'package.json': JSON.stringify({ name: 'root', private: true }),
    'sheriff.json': JSON.stringify({ apps: ['api'], ignore }),
    'api/package.json': JSON.stringify({ name: 'api' }),
    ...Object.fromEntries(files.map((file) => [`api/${file}`, BROKEN])),
  });
  const discovery = await discoverApps(root);
  const app = discovery.apps.find((found) => found.name === 'api');
  if (!app) throw new Error(JSON.stringify(discovery.problems));
  await writeProfile(app);
  await mkdir(join(app.dir, 'node_modules'));
  await symlink(join(SHERIFF_MODULES, '@ianvs'), join(app.dir, 'node_modules', '@ianvs'));
  const read = async (command: string[]) =>
    [...new Set([...(await runCommand(command, app.dir)).output.matchAll(REPORTED)].map((match) => match[1] ?? ''))].sort(byText);
  return {
    referee: (await projectFiles(app)).filter((path) => path.endsWith('.ts')).sort(byText),
    oxlint: await read([join(SHERIFF_MODULES, '.bin', 'oxlint'), '--format', 'unix', '.']),
    prettier: await read([join(SHERIFF_MODULES, '.bin', 'prettier'), '--list-different', '.']),
  };
}

describe('sheriff.json#ignore read alike by the referee and the local tools', () => {
  it.each([
    ['a slashless name met only in an inner folder', ['deep', 'sub/'], ['src/main.ts', 'src/deep/q.ts', 'src/sub/w.ts'], ['src/main.ts']],
    ['a root pattern naming the app’s folder, tied to it', ['api/gen'], ['src/main.ts', 'gen/a.ts', 'src/gen/b.ts'], ['src/gen/b.ts', 'src/main.ts']],
    [
      'the same folder pattern with a trailing slash, still tied to it',
      ['api/gen/'],
      ['src/main.ts', 'gen/a.ts', 'src/gen/b.ts'],
      ['src/gen/b.ts', 'src/main.ts'],
    ],
  ])('%s', async (_case, ignore, files, expected) => {
    const { referee, oxlint, prettier } = await parity(ignore, files);
    expect({ referee, oxlint, prettier }).toEqual({ referee: expected, oxlint: expected, prettier: expected });
  });
});

describe('sheriff.json#ignore patterns the tools read differently', () => {
  const problems = async (ignore: string[], files: string[] = ['src/main.ts']) => {
    const root = await makeProject({
      'package.json': JSON.stringify({ name: 'root', private: true }),
      'sheriff.json': JSON.stringify({ apps: ['api'], ignore }),
      'api/package.json': JSON.stringify({ name: 'api' }),
      ...Object.fromEntries(files.map((file) => [`api/${file}`, 'export const value = 1;\n'])),
    });
    const discovery = await discoverApps(root);
    return { texts: discovery.problems.map((problem) => problem.text), ignore: discovery.apps[0]?.ignore ?? [] };
  };

  it.each([
    ['!src/keep.ts', 'olumsuzlama (!)'],
    ['src/{keep,other}.ts', 'süslü parantez'],
    ['#main.ts', 'başta # (yorum)'],
    [String.raw`src/\#main.ts`, 'kaçış (\\)'],
    ['src/main.ts ', 'sonda boşluk'],
  ])('rejects %j and leaves it out, so the referee never empties the app', async (pattern, kind) => {
    const { texts, ignore } = await problems(['gen/**', pattern]);
    expect(texts).toEqual([`ignore deseni desteklenmiyor: ${pattern} (${kind}; oxlint, Prettier ve sheriff aynı okumuyor)`]);
    expect(ignore).not.toContain(pattern);
    expect(ignore).toContain('gen/**');
  });

  it('fails a pattern that names a file only in another letter case, which Prettier alone skips', async () => {
    const { texts } = await problems(['src/Keep.ts'], ['src/main.ts', 'src/keep.ts']);
    expect(texts).toEqual([
      'ignore deseni dosyaya yalnız büyük-küçük harf farkıyla uyuyor: src/Keep.ts (api/src/keep.ts); Prettier harfe bakmaz, oxlint ve sheriff bakar, desen dosyanın yazımıyla yazılmalı',
    ]);
  });

  it('accepts what the three tools read alike', async () => {
    expect((await problems(['src/main.ts', 'gen/', '*.local.ts', 'src/**/legacy'])).texts).toEqual([]);
  });
});

describe('sheriff.json#ignore problems as the CLI prints them under bun', () => {
  it('writes the escape rejection with its Turkish letters, never as \\u escapes', async () => {
    const root = await makeProject({
      'package.json': JSON.stringify({ name: 'root', private: true }),
      'sheriff.json': JSON.stringify({ apps: ['api'], ignore: [String.raw`src/\#main.ts`] }),
      'api/package.json': JSON.stringify({ name: 'api' }),
      'api/src/main.ts': 'export const value = 1;\n',
    });
    const { stdout } = await runCommand(['bun', CLI, 'sync'], root);
    expect(stdout).toContain('(kaçış (\\); oxlint, Prettier ve sheriff aynı okumuyor)');
  });
});
