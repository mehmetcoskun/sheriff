import { chmod, mkdir, symlink, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { runCommand } from '#src/source/run-command';
import { setupStep } from '#src/steps/setup/setup-step';
import { makeApp, makeProject } from './fixture';

const CLI = join(import.meta.dirname, '..', 'src', 'cli.ts');
const EXECUTABLE = 0o755;
// The exact hook text the setup step asks for, run by a real git commit.
const COMMIT_MSG_HOOK = '#!/bin/sh\nexec bun run --silent check commit-msg "$1"\n';

async function commit(dir: string, message: string): Promise<number> {
  const { code } = await runCommand(['git', '-c', 'user.name=test', '-c', 'user.email=test@example.com', 'commit', '-q', '--allow-empty', '-m', message], dir);
  return code;
}

describe('commit-msg hook in a real git commit', () => {
  it('blocks a bad message and lets a good one through, with the form the setup step accepts', async () => {
    const dir = await makeProject({ 'package.json': JSON.stringify({ name: 'shop', private: true, scripts: { check: 'sheriff' } }) });
    await mkdir(join(dir, 'node_modules', '.bin'), { recursive: true });
    await symlink(CLI, join(dir, 'node_modules', '.bin', 'sheriff'));
    await mkdir(join(dir, '.githooks'));
    await writeFile(join(dir, '.githooks', 'commit-msg'), COMMIT_MSG_HOOK);
    await chmod(join(dir, '.githooks', 'commit-msg'), EXECUTABLE);
    await runCommand(['git', 'config', 'core.hooksPath', '.githooks'], dir);
    expect(await commit(dir, 'add screen')).toBe(1);
    expect(await commit(dir, '[FEAT]: Yeni ekran\n\nCo-Authored-By: Ayşe <a@b.c>')).toBe(1);
    expect(await commit(dir, '[FEAT]: Yeni ekran')).toBe(0);
    const outcome = await setupStep([makeApp(dir)], dir).run(makeApp(dir), dir);
    const texts = Array.isArray(outcome) ? outcome.map((finding) => finding.text) : [];
    expect(texts.filter((text) => text.includes('commit-msg') || text.includes('mesaj'))).toEqual([]);
  });
});
