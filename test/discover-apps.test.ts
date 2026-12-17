import { symlink } from 'node:fs/promises';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { discoverApps } from '#src/apps/discover-apps';
import { GENERATED_IGNORE } from '#src/apps/project-config';
import { runChecks } from '#src/run-checks';
import { makeProject } from './fixture';

const TSCONFIG_WITH_COMMENTS = ['{', '  // Bundler mode', '  "compilerOptions": { "paths": { "@/*": ["./src/renderer/src/*"], }, },', '}'].join('\n');

describe('discoverApps', () => {
  it('finds subfolder apps with their source dirs, React, locales and aliases', async () => {
    const root = await makeProject({
      'package.json': JSON.stringify({ name: 'root' }),
      'kiosk/package.json': JSON.stringify({ devDependencies: { react: '19' }, scripts: { lint: 'oxlint src' } }),
      'kiosk/tsconfig.web.json': TSCONFIG_WITH_COMMENTS,
      'kiosk/src/renderer/src/locales/en.json': '{}',
      'backend/package.json': JSON.stringify({ imports: { '#/*': './src/*' } }),
      'backend/src/main.ts': '',
      'backend/test/app.e2e-spec.ts': '',
      'notes/readme.md': '',
    });
    const { apps, problems } = await discoverApps(root);
    expect(problems).toEqual([]);
    expect(apps.map((app) => app.name)).toEqual(['backend', 'kiosk']);
    expect(apps[0]).toMatchObject({ sourceDirs: ['src', 'test'], hasReact: false, localesDirs: [], aliases: [{ prefix: '#/', target: 'src' }] });
    expect(apps[1]).toMatchObject({ sourceDirs: ['src'], hasReact: true, localesDirs: ['src/renderer/src/locales'], scripts: { lint: 'oxlint src' } });
    expect(apps[1]?.aliases).toEqual([{ prefix: '@/', target: 'src/renderer/src' }]);
  });

  it('treats the root as an app when it has src/, and lets sheriff.json pick apps and add ignores', async () => {
    const root = await makeProject({
      'package.json': JSON.stringify({ name: 'tool' }),
      'src/cli.ts': '',
      'web/package.json': '{}',
      'sheriff.json': JSON.stringify({ apps: ['.'], ignore: ['**/legacy/**'] }),
    });
    const { apps } = await discoverApps(root);
    expect(apps.map((app) => app.name)).toEqual(['.']);
    expect(apps[0]?.ignore).toContain('**/legacy/**');
  });

  it('reads dependencies from all four manifest groups', async () => {
    const groups = { dependencies: { a: '1' }, devDependencies: { b: '1' }, peerDependencies: { c: '1' }, optionalDependencies: { d: '1' } };
    const root = await makeProject({ 'web/package.json': JSON.stringify(groups) });
    const { apps } = await discoverApps(root);
    expect(apps.find((app) => app.name === 'web')?.dependencies).toEqual(['a', 'b', 'c', 'd']);
  });

  it('skips folders that git ignores', async () => {
    const root = await makeProject({
      'package.json': JSON.stringify({ name: 'root' }),
      '.gitignore': 'web-old/\n',
      'web/package.json': '{}',
      'web-old/package.json': '{}',
    });
    const { apps } = await discoverApps(root);
    expect(apps.map((app) => app.name)).toEqual(['web']);
  });
});

describe('discoverApps workspaces and errors', () => {
  it('expands workspaces into root-relative ids, keeps uncommitted apps and opens a linked folder once', async () => {
    const root = await makeProject({
      'package.json': JSON.stringify({ name: 'root', workspaces: ['apps/*', 'packages/*'] }),
      'apps/web/package.json': '{}',
      'apps/repo/package.json': '{}',
      'packages/ui/package.json': JSON.stringify({ peerDependencies: { react: '19' } }),
      'tools/package.json': '{}',
    });
    await symlink(join(root, 'apps', 'web'), join(root, 'packages', 'web-link'));
    const { apps } = await discoverApps(root);
    expect(apps.map((app) => [app.name, app.hasReact])).toEqual([
      ['apps/repo', false],
      ['apps/web', false],
      ['packages/ui', true],
    ]);
  });

  it('gives a first-level folder named repo its own id, apart from the repo-level results', async () => {
    const root = await makeProject({ 'repo/package.json': '{}' });
    expect((await discoverApps(root)).apps.map((app) => app.name)).toEqual(['./repo']);
  });

  it('adds the root app/ folder as source only for Expo Router', async () => {
    const root = await makeProject({
      'mobile/package.json': JSON.stringify({ dependencies: { 'expo-router': '5' } }),
      'mobile/app/index.tsx': '',
      'web/package.json': '{}',
      'web/app/index.tsx': '',
    });
    expect((await discoverApps(root)).apps.map((app) => [app.name, app.sourceDirs])).toEqual([
      ['mobile', ['app']],
      ['web', []],
    ]);
  });

  it('finds every locales folder of the sources, not the ones inside another or in node_modules', async () => {
    const root = await makeProject({
      'web/package.json': '{}',
      'web/src/locales/tr.json': '{}',
      'web/src/locales/extra/locales/en.json': '{}',
      'web/src/features/pay/locales/tr.ts': '',
      'web/src/node_modules/lib/locales/x.json': '{}',
    });
    expect((await discoverApps(root)).apps[0]?.localesDirs).toEqual(['src/features/pay/locales', 'src/locales']);
  });

  it('adds a TanStack routesDirectory outside src as source, once, and a top-level routes folder when none is configured', async () => {
    const root = await makeProject({
      'web/package.json': JSON.stringify({ dependencies: { '@tanstack/react-router': '1' } }),
      'web/tsr.config.json': '{ "routesDirectory": "./pages/" }',
      'web/src/main.tsx': '',
      'web/pages/index.tsx': '',
      'admin/package.json': JSON.stringify({ dependencies: { '@tanstack/react-router': '1' } }),
      'admin/tsr.config.json': '{ "routesDirectory": "src/routes" }',
      'admin/src/main.tsx': '',
      'site/package.json': JSON.stringify({ dependencies: { '@tanstack/react-router': '1' } }),
      'site/src/main.tsx': '',
      'site/routes/index.tsx': '',
    });
    expect((await discoverApps(root)).apps.map((app) => [app.name, app.sourceDirs])).toEqual([
      ['admin', ['src']],
      ['site', ['src', 'routes']],
      ['web', ['src', 'pages']],
    ]);
  });

  it('reports listed apps that are missing, unknown keys, broken JSON and an empty project', async () => {
    const listed = await makeProject({ 'web/package.json': '{}', 'sheriff.json': JSON.stringify({ apps: ['web', 'admin'], ignores: ['x'] }) });
    expect((await discoverApps(listed)).problems).toEqual([
      { file: 'sheriff.json', text: 'bilinmeyen anahtar: ignores' },
      { file: 'sheriff.json', text: 'listede var, bulunamadı: admin (klasör ya da package.json yok)' },
    ]);
    const broken = await makeProject({ 'web/package.json': '{}', 'sheriff.json': '{ "apps": [' });
    expect((await discoverApps(broken)).problems).toEqual([{ file: 'sheriff.json', text: expect.stringContaining('okunamıyor') }]);
    const empty = await makeProject({ 'README.md': '' });
    expect((await discoverApps(empty)).problems).toEqual([{ file: 'package.json', text: 'uygulama bulunamadı (package.json taşıyan klasör yok)' }]);
  });
});

describe('sheriff.json ignore patterns', () => {
  it('reads a pattern from the app folder or from the root, and reports one that matches nothing', async () => {
    const root = await makeProject({
      'web/package.json': '{}',
      'web/src/legacy/old.ts': '',
      'web/src/gen/out.ts': '',
      'sheriff.json': JSON.stringify({ ignore: ['web/src/legacy/**', 'src/gen/**', 'src/olds/**'] }),
    });
    const { apps, problems, notes } = await discoverApps(root);
    expect(apps[0]?.ignore).toEqual([...GENERATED_IGNORE, 'src/legacy/**', 'src/gen/**', 'src/olds/**']);
    expect(problems).toEqual([]);
    expect(notes).toEqual([{ file: 'sheriff.json', text: 'ignore deseni hiçbir dosyaya uymuyor: src/olds/** (uygulama klasörüne ya da köke göre yazılır)' }]);
  });

  it('shows a pattern that matches nothing as a note of the discovery step, which stays green (R11.5)', async () => {
    const root = await makeProject({
      'web/package.json': '{}',
      'web/src/a.ts': '',
      'sheriff.json': JSON.stringify({ ignore: ['src/olds/**'] }),
    });
    const options = { isJson: true, isQuiet: true, isHook: false, only: 'none' };
    const report = await runChecks({ repo: root, apps: root }, await discoverApps(root), options);
    expect(report.results['repo']?.['discovery']).toMatchObject({
      status: 'pass',
      count: 0,
      notes: [{ file: 'sheriff.json', text: expect.stringContaining('src/olds/**') }],
    });
  });
});

describe('discoverApps lintExceptions', () => {
  it('gives each app its own lintExceptions and reports a malformed entry or an unknown app', async () => {
    const exception = { app: 'web', rule: 'react/incompatible-library', files: ['src/table.tsx'], reason: 'React Compiler kullanılmıyor' };
    const root = await makeProject({
      'web/package.json': '{}',
      'api/package.json': '{}',
      'sheriff.json': JSON.stringify({ lintExceptions: [exception, { ...exception, app: 'admin' }, { app: 'web', rule: 'x', files: [] }] }),
    });
    const { apps, problems } = await discoverApps(root);
    expect(apps.find((app) => app.name === 'web')?.lintExceptions).toEqual([
      { rule: 'react/incompatible-library', files: ['src/table.tsx'], reason: 'React Compiler kullanılmıyor' },
    ]);
    expect(apps.find((app) => app.name === 'api')?.lintExceptions).toEqual([]);
    expect(problems.map((problem) => problem.text)).toEqual([
      'lintExceptions her öğesi { "app": "…", "rule": "…", "files": ["…"], "reason": "…" } olmalı',
      'lintExceptions uygulaması bulunamadı: admin',
    ]);
  });
});
