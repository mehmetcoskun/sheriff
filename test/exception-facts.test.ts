import { describe, expect, it, vi } from 'vitest';
import { appProfile } from '#src/profile/app-profile';
import { makeApp, makeProject } from './fixture';

const calls = vi.hoisted((): string[][] => []);
vi.mock('#src/source/run-command', async (original) => {
  const actual = await original<typeof import('#src/source/run-command')>();
  return {
    ...actual,
    runCommand: (argv: string[], ...rest: Parameters<typeof actual.runCommand> extends [string[], ...infer Tail] ? Tail : never) => {
      calls.push(argv);
      return actual.runCommand(argv, ...rest);
    },
  };
});

describe('appProfile without lint exceptions (S2)', () => {
  it('never asks oxlint for its rule list when the app has no exception to judge', async () => {
    const dir = await makeProject({ 'package.json': '{}\n', 'src/main.ts': 'export const port = 1;\n' });
    await appProfile(makeApp(dir, { hasReact: false }));
    expect(calls.filter((argv) => argv.includes('--rules'))).toEqual([]);
  });
});
