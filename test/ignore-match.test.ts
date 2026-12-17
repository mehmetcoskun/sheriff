import { describe, expect, it } from 'vitest';
import { isIgnoredPath } from '#src/source/ignore-match';
import { projectFiles, userIgnoredFiles } from '#src/source/project-files';
import { makeApp, makeProject } from './fixture';

describe('sheriff.json ignore read as .gitignore and .prettierignore read it (S2)', () => {
  it.each([
    ['*.local.ts', 'src/sub/x.local.ts'],
    ['*.local.ts', 'y.local.ts'],
    ['tmp', 'tmp/z.ts'],
    ['tmp', 'src/tmp/z.ts'],
    ['tmp/', 'src/tmp/z.ts'],
    ['/scripts', 'scripts/run.ts'],
    ['src/legacy', 'src/legacy/a/b.ts'],
    ['**/legacy/**', 'src/legacy/a.ts'],
    ['src/*.gen.ts', 'src/routes.gen.ts'],
  ])('%j leaves out %s', (pattern, path) => {
    expect(isIgnoredPath(path, [pattern])).toBe(true);
  });

  it.each([
    ['/scripts', 'src/scripts/run.ts'],
    ['src/legacy', 'web/src/legacy/a.ts'],
    ['tmp/', 'src/tmp'],
    ['*.local.ts', 'src/local.ts'],
    ['src/*.gen.ts', 'src/sub/routes.gen.ts'],
  ])('%j keeps %s', (pattern, path) => {
    expect(isIgnoredPath(path, [pattern])).toBe(false);
  });

  it('takes the same files out of every step that the local tools skip', async () => {
    const dir = await makeProject({
      'package.json': '{}\n',
      'src/main.ts': 'export const a = 1;\n',
      'src/y.local.ts': 'export const b = 1;\n',
      'src/sub/x.local.ts': 'export const c = 1;\n',
      'tmp/z.ts': 'export const d = 1;\n',
      'root.ts': 'export const e = 1;\n',
      'src/root.ts': 'export const f = 1;\n',
    });
    const app = makeApp(dir, { ignore: ['*.local.ts', 'tmp', '/root.ts'] });
    expect((await projectFiles(app)).filter((path) => path.endsWith('.ts')).sort()).toEqual(['src/main.ts', 'src/root.ts']);
    expect((await userIgnoredFiles(app)).sort()).toEqual(['root.ts', 'src/sub/x.local.ts', 'src/y.local.ts', 'tmp/z.ts']);
  });
});
