import { mkdtemp } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { runCommand } from '#src/source/run-command';
import { commitFindings, commitsStep, privateNotesStep } from '#src/steps/repo-steps';
import { findingsOf, makeApp, makeProject } from './fixture';

async function git(dir: string, ...args: string[]): Promise<void> {
  await runCommand(['git', '-c', 'user.name=test', '-c', 'user.email=test@example.com', ...args], dir);
}

describe('commitFindings', () => {
  it('accepts [FEAT]/[UPDATE]/[FIX] subjects without attribution', () => {
    expect(commitFindings([{ hash: 'a1', subject: '[FIX]: Sepet toplamı düzeldi', body: '' }])).toEqual([]);
  });

  it('rejects a subject without the prefix and a body with attribution', () => {
    expect(
      commitFindings([
        { hash: 'a1', subject: 'fix cart', body: '' },
        { hash: 'b2', subject: '[FEAT]: Yeni ekran', body: 'Co-Authored-By: Someone <x@y.z>' },
      ]),
    ).toEqual([
      { file: 'a1', text: 'commit başlığı [FEAT]/[UPDATE]/[FIX]: ile başlamalı: fix cart' },
      { file: 'b2', text: 'commit mesajında co-author ya da üretici notu var' },
    ]);
  });
});

describe('repo steps on a real repository', () => {
  it('checks only unpushed commits and flags committed private notes', async () => {
    const dir = await makeProject({ 'readme.txt': 'x', 'CLAUDE.md': 'notes' });
    await git(dir, 'init', '-q', '-b', 'main');
    await git(dir, 'add', 'readme.txt');
    await git(dir, 'commit', '-q', '-m', 'initial');
    await git(dir, 'branch', 'pushed');
    await git(dir, 'branch', '--set-upstream-to=pushed');
    await git(dir, 'add', 'CLAUDE.md');
    await git(dir, 'commit', '-q', '-m', 'add notes');
    const app = makeApp(dir);
    expect(findingsOf(await commitsStep.run(app, dir)).map((finding) => finding.text)).toEqual([
      'commit başlığı [FEAT]/[UPDATE]/[FIX]: ile başlamalı: add notes',
    ]);
    expect(await privateNotesStep.run(app, dir)).toEqual([{ file: 'CLAUDE.md', text: 'iç not repoya girmez (.git/info/exclude)' }]);
  });

  it('without an upstream checks what no remote has, and with no remote at all every commit', async () => {
    const remote = await mkdtemp(join(tmpdir(), 'sheriff-remote-'));
    await git(remote, 'init', '-q', '--bare');
    const dir = await makeProject({ 'a.txt': 'a', 'b.txt': 'b' });
    await git(dir, 'add', 'a.txt');
    await git(dir, 'commit', '-q', '-m', 'first');
    const subjects = async (): Promise<string[]> => findingsOf(await commitsStep.run(makeApp(dir), dir)).map((finding) => finding.text);
    expect(await subjects()).toEqual(['commit başlığı [FEAT]/[UPDATE]/[FIX]: ile başlamalı: first']);
    await git(dir, 'remote', 'add', 'origin', remote);
    await git(dir, 'push', '-q', 'origin', 'HEAD:refs/heads/main');
    await git(dir, 'add', 'b.txt');
    await git(dir, 'commit', '-q', '-m', 'second');
    expect(await subjects()).toEqual(['commit başlığı [FEAT]/[UPDATE]/[FIX]: ile başlamalı: second']);
  });

  it('passes a repository without commits and fails a folder that is not a repository', async () => {
    const empty = await makeProject({});
    expect(await commitsStep.run(makeApp(empty), empty)).toEqual([]);
    const plain = await mkdtemp(join(tmpdir(), 'sheriff-plain-'));
    const [commits, notes] = await Promise.all([commitsStep.run(makeApp(plain), plain), privateNotesStep.run(makeApp(plain), plain)]);
    expect([commits, notes]).toEqual([
      [{ file: '', text: expect.stringContaining('git deposu değil') }],
      [{ file: '', text: expect.stringContaining('git deposu değil') }],
    ]);
  });
});
