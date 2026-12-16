import { describe, expect, it } from 'vitest';
import { discoverApps } from '#src/apps/discover-apps';
import { runCommand } from '#src/source/run-command';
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
    const apps = await discoverApps(root);
    expect(apps.map((app) => app.name)).toEqual(['backend', 'kiosk']);
    expect(apps[0]).toMatchObject({ sourceDirs: ['src', 'test'], hasReact: false, localesDir: null, aliases: [{ prefix: '#/', target: 'src' }] });
    expect(apps[1]).toMatchObject({ sourceDirs: ['src'], hasReact: true, localesDir: 'src/renderer/src/locales', scripts: { lint: 'oxlint src' } });
    expect(apps[1]?.aliases).toEqual([{ prefix: '@/', target: 'src/renderer/src' }]);
  });

  it('treats the root as an app when it has src/, and lets sheriff.json pick apps and add ignores', async () => {
    const root = await makeProject({
      'package.json': JSON.stringify({ name: 'tool' }),
      'src/cli.ts': '',
      'web/package.json': '{}',
      'sheriff.json': JSON.stringify({ apps: ['.'], ignore: ['**/legacy/**'] }),
    });
    const apps = await discoverApps(root);
    expect(apps.map((app) => app.name)).toEqual(['tool']);
    expect(apps[0]?.ignore).toContain('**/legacy/**');
  });

  it('skips folders that git ignores', async () => {
    const root = await makeProject({
      'package.json': JSON.stringify({ name: 'root' }),
      '.gitignore': 'web-old/\n',
      'web/package.json': '{}',
      'web-old/package.json': '{}',
    });
    await runCommand(['git', 'init', '-q'], root);
    const apps = await discoverApps(root);
    expect(apps.map((app) => app.name)).toEqual(['web']);
  });
});
