import { writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { runCommand } from '#src/source/run-command';
import { dryRunFindings, packagesStep } from '#src/steps/tools/packages-step';
import { makeApp, makeProject } from './fixture';

const LOCAL_PACKAGE = (name: string): string => JSON.stringify({ name, version: '1.0.0' });

describe('packagesStep', () => {
  it('passes when bun.lock matches package.json and fails once package.json is edited by hand', async () => {
    const dir = await makeProject({
      'a/package.json': LOCAL_PACKAGE('a'),
      'b/package.json': LOCAL_PACKAGE('b'),
      'package.json': JSON.stringify({ name: 'x', dependencies: { a: 'file:./a' } }),
    });
    await runCommand(['bun', 'install'], dir);
    expect(await packagesStep.run(makeApp(dir), dir)).toEqual([]);
    await writeFile(`${dir}/package.json`, JSON.stringify({ name: 'x', dependencies: { a: 'file:./a', b: 'file:./b' } }));
    expect(await packagesStep.run(makeApp(dir), dir)).toHaveLength(1);
  });

  it('compares a workspace member with its entry in the root bun.lock', async () => {
    const root = await makeProject({
      'package.json': JSON.stringify({ name: 'root', workspaces: ['apps/*'] }),
      'libs/a/package.json': LOCAL_PACKAGE('a'),
      'apps/web/package.json': JSON.stringify({ name: 'web', dependencies: { a: 'file:../../libs/a' } }),
    });
    await runCommand(['bun', 'install'], root);
    const app = makeApp(join(root, 'apps', 'web'), { dependencies: ['a'] });
    expect(await packagesStep.run(app, root)).toEqual([]);
    await writeFile(
      join(root, 'apps', 'web', 'package.json'),
      JSON.stringify({ name: 'web', dependencies: { a: 'file:../../libs/a' }, devDependencies: { b: '1' } }),
    );
    expect(await packagesStep.run(app, root)).toEqual([
      { file: 'package.json', text: 'bun.lock ile uyuşmayan bağımlılık (bun add / bun remove ile değiştirip bun install): devDependencies.b' },
    ]);
  });

  it('fails other lockfiles and a missing bun.lock, but not an app without dependencies', async () => {
    const dir = await makeProject({ 'package.json': JSON.stringify({ name: 'x', dependencies: { a: '1' } }), 'package-lock.json': '{}' });
    expect(await packagesStep.run(makeApp(dir, { dependencies: ['a'] }), dir)).toEqual([
      { file: 'package-lock.json', text: 'yalnız bun.lock kullanılır; package-lock.json kaldırılmalı' },
      { file: 'bun.lock', text: 'bun.lock yok; paketler bun add ile kurulmalı' },
    ]);
    const bare = await makeProject({ 'package.json': JSON.stringify({ name: 'x' }) });
    expect(await packagesStep.run(makeApp(bare), bare)).toEqual([]);
  });

  it('reports a broken bun.lock as one tool error, not as a hand edit', async () => {
    const dir = await makeProject({ 'package.json': JSON.stringify({ name: 'x', dependencies: { a: '1' } }), 'bun.lock': '{ broken' });
    expect(await packagesStep.run(makeApp(dir, { dependencies: ['a'] }), dir)).toEqual([
      { file: '', text: expect.stringMatching(/^araç hatası: /), isToolError: true },
    ]);
  });

  it('names a range edited by hand even when the lockfile still satisfies it, without going to the network', async () => {
    const dir = await makeProject({
      'a/package.json': LOCAL_PACKAGE('a'),
      'package.json': JSON.stringify({ name: 'x', optionalDependencies: { a: 'file:./a' } }),
    });
    await runCommand(['bun', 'install'], dir);
    expect(await packagesStep.run(makeApp(dir, { dependencies: ['a'] }), dir)).toEqual([]);
    await writeFile(join(dir, 'package.json'), JSON.stringify({ name: 'x', optionalDependencies: { a: 'file:./a/' } }));
    expect(await packagesStep.run(makeApp(dir, { dependencies: ['a'] }), dir)).toEqual([
      { file: 'package.json', text: 'bun.lock ile uyuşmayan bağımlılık (bun add / bun remove ile değiştirip bun install): optionalDependencies.a' },
    ]);
  });

  it('treats a workspace pattern written with ./ like the same pattern without it', async () => {
    const root = await makeProject({
      'package.json': JSON.stringify({ name: 'root', workspaces: ['./apps/*'] }),
      'apps/web/package.json': JSON.stringify({ name: 'web' }),
    });
    await runCommand(['bun', 'install'], root);
    await writeFile(join(root, 'apps', 'web', 'package.json'), JSON.stringify({ name: 'web', dependencies: { b: '1' } }));
    expect(await packagesStep.run(makeApp(join(root, 'apps', 'web'), { dependencies: ['b'] }), root)).toEqual([
      { file: 'package.json', text: 'bun.lock ile uyuşmayan bağımlılık (bun add / bun remove ile değiştirip bun install): dependencies.b' },
    ]);
  });
});

describe('dryRunFindings', () => {
  it('tells a lockfile mismatch from a check that could not reach a verdict', () => {
    const registry = 'Resolving dependencies\nerror: ConnectionRefused downloading package manifest left-pad\nerror: left-pad@1.3.0 failed to resolve';
    expect(dryRunFindings(1, registry)).toEqual([
      {
        file: 'bun.lock',
        text: 'bun.lock doğrulanamadı: bun, kilitte olmayan bir paket için kayıt deposuna gitmek istedi (bun install ile kilidi tamamlayın): error: ConnectionRefused downloading package manifest left-pad',
      },
    ]);
    expect(dryRunFindings(1, 'error: lockfile had changes, but lockfile is frozen')[0]?.file).toBe('package.json');
    expect(dryRunFindings(0, 'Checked 3 installs across 4 packages (no changes)')).toEqual([]);
  });
});
