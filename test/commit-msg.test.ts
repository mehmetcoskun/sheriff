import { writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { messageFindings, storedMessage } from '#src/commit-msg';
import { runCommand } from '#src/source/run-command';
import { makeProject } from './fixture';

const CLI = join(import.meta.dirname, '..', 'src', 'cli.ts');

describe('storedMessage', () => {
  it('drops comment lines and everything below the verbose scissors line', () => {
    const raw = [
      '[FIX]: Sepet toplamı düzeldi',
      '',
      'Ayrıntı',
      '# Please enter the commit message',
      '# ------------------------ >8 ------------------------',
      'diff --git a/x b/x',
    ].join('\n');
    expect(storedMessage(raw)).toBe('[FIX]: Sepet toplamı düzeldi\n\nAyrıntı');
    expect(storedMessage('# comment\n\n  [FIX]: x\n\n')).toBe('  [FIX]: x');
  });
});

describe('messageFindings', () => {
  it('applies the commits rules to a message before it is committed', () => {
    expect(messageFindings('[FEAT]: Yeni ekran')).toEqual([]);
    expect(messageFindings('add screen')).toEqual([{ file: 'commit mesajı', text: 'commit başlığı [FEAT]/[UPDATE]/[FIX]: ile başlamalı: add screen' }]);
  });
});

describe('sheriff commit-msg', () => {
  it('exits 0 for a valid message, 1 for an invalid one and 2 without a file', async () => {
    const dir = await makeProject({});
    await writeFile(join(dir, 'good'), '[UPDATE]: Rapor sadeleşti\n# comment\n');
    await writeFile(join(dir, 'bad'), '[FEAT]: Yeni ekran\n\nCo-Authored-By: Someone <x@y.z>\n');
    const [good, bad, missing] = await Promise.all([
      runCommand(['bun', CLI, 'commit-msg', 'good'], dir),
      runCommand(['bun', CLI, 'commit-msg', 'bad'], dir),
      runCommand(['bun', CLI, 'commit-msg'], dir),
    ]);
    expect([good.code, bad.code, missing.code]).toEqual([0, 1, 2]);
    expect(bad.output).toContain('✗ commit mesajında yasak satır: Co-Authored-By: Someone <x@y.z>');
  });
});
