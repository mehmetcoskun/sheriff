import { mkdtemp, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { runCommand } from '#src/source/run-command';
import { commitsStep, privateNotesStep } from '#src/steps/repo-steps';
import { findingsOf, makeApp, makeProject } from './fixture';

async function git(dir: string, ...args: string[]): Promise<void> {
  await runCommand(['git', '-c', 'user.name=test', '-c', 'user.email=test@example.com', ...args], dir);
}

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
    const bare = await mkdtemp(join(tmpdir(), 'sheriff-bare-'));
    await git(bare, 'init', '-q', '--bare');
    expect(await commitsStep.run(makeApp(bare), bare)).toEqual([{ file: '', text: 'git deposu değil: çalışma ağacı yok (false)' }]);
  });
});

describe('commitsStep edge cases', () => {
  it('passes an orphan branch with no commit yet and fails a HEAD git cannot read', async () => {
    const dir = await makeProject({ 'a.txt': 'x' });
    await git(dir, 'add', 'a.txt');
    await git(dir, 'commit', '-q', '-m', 'first');
    await git(dir, 'checkout', '-q', '--orphan', 'fresh');
    expect(await commitsStep.run(makeApp(dir), dir)).toEqual([]);
    await writeFile(join(dir, '.git', 'HEAD'), 'not a ref\n');
    expect(await commitsStep.run(makeApp(dir), dir)).toEqual([{ file: '', text: expect.stringMatching(/^(HEAD okunamadı|git deposu değil)/) }]);
  });
});

describe('privateNotesStep', () => {
  it('flags every private note in any folder and any case, and leaves look-alikes alone', async () => {
    const files = {
      'CLAUDE.local.md': 'x',
      'apps/web/claude.md': 'x',
      'docs/Agents.MD': 'x',
      'ROADMAP.md': 'x',
      'docs/roadmap.md.txt': 'x',
      'my-claude.md': 'x',
    };
    const dir = await makeProject(files);
    await git(dir, 'add', '.');
    const notes = await privateNotesStep.run(makeApp(dir), dir);
    expect(
      findingsOf(notes)
        .map((finding) => finding.file)
        .sort(),
    ).toEqual(['CLAUDE.local.md', 'ROADMAP.md', 'apps/web/claude.md', 'docs/Agents.MD']);
  });
});
