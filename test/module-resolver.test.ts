import { describe, expect, it } from 'vitest';
import { moduleResolver } from '#src/steps/structure/module-resolver';
import { makeProject } from './fixture';

describe('moduleResolver', () => {
  it('finds the file itself, an emitted name, an added extension and a folder index, in that order', async () => {
    const dir = await makeProject({ 'src/a.ts': '', 'src/b/index.tsx': '', 'src/c.json': '{}', 'src/logo.png': '' });
    const resolve = moduleResolver(dir);
    expect(['src/a', 'src/a.js', 'src/b', 'src/c', 'src/logo.png', 'src/missing', 'src'].map(resolve)).toEqual([
      'src/a.ts',
      'src/a.ts',
      'src/b/index.tsx',
      'src/c.json',
      'src/logo.png',
      null,
      null,
    ]);
  });
});
