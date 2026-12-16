import { runCommand } from '#src/source/run-command';
import type { Finding, Step } from '#src/types';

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
