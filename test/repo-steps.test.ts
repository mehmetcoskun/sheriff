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
});
