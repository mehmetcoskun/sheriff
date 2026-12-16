import { writeFile } from 'node:fs/promises';
import { describe, expect, it } from 'vitest';
import { runCommand } from '#src/source/run-command';
import { packagesStep } from '#src/steps/tools/packages-step';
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
});
