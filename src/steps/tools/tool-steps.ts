import { packageBin } from '#src/source/package-bin';
import { runCommand } from '#src/source/run-command';
import type { Finding, Step } from '#src/types';
import { matches, tail } from './tool-output';

const PRETTIER_WARNING = /^\[warn\] (\S+\.\w+)$/;
const LOCKFILE_CHANGED = /lockfile had changes/;

function lockfileFindings(code: number, output: string): Finding[] {
  if (code === 0 && !LOCKFILE_CHANGED.test(output)) return [];
  return [{ file: 'package.json', text: 'package.json elle değişmiş ya da bun.lock güncel değil; paketi bun add / bun remove ile kurun.' }];
}

export const packagesStep: Step = {
  key: 'packages',
  title: 'Paketler bun add ile kurulmuş (package.json ve bun.lock uyumlu)',
  run: async (app) => {
    const { code, output } = await runCommand(['bun', 'install', '--frozen-lockfile', '--dry-run'], app.dir);
    return lockfileFindings(code, output);
  },
};

export const formatStep: Step = {
  key: 'format',
  title: 'Prettier biçimi (satır 160)',
  run: async (app) => {
    if (app.sourceDirs.length === 0) return { reason: 'kaynak klasörü yok' };
    const { code, output } = await runCommand(['bun', packageBin('prettier', 'bin/prettier.cjs'), '--check', ...app.sourceDirs], app.dir);
    if (code === 0) return [];
    const files = matches(output, PRETTIER_WARNING, (match) => ({ file: match[1] ?? '', text: 'prettier biçiminde değil' }));
    return files.length > 0 ? files : tail(output);
  },
};
