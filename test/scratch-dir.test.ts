import { mkdtemp } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { isAbsolute, join, relative } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { scratchDir } from '#src/source/scratch-dir';

const SAVED_TMPDIR = process.env['TMPDIR'];

afterEach(() => {
  if (SAVED_TMPDIR === undefined) delete process.env['TMPDIR'];
  else process.env['TMPDIR'] = SAVED_TMPDIR;
});

describe('scratchDir (inceleme 16 B3.2)', () => {
  it('makes an absolute folder even when TMPDIR is written relative to the current folder', async () => {
    const base = await mkdtemp(join(tmpdir(), 'sheriff-base-'));
    process.env['TMPDIR'] = relative(process.cwd(), base);
    const dir = await scratchDir('sheriff-x-');
    expect(isAbsolute(dir)).toBe(true);
    expect(dir.startsWith(base)).toBe(true);
  });
});
