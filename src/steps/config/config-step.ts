import type { Step } from '#src/types';
import { oxlintConfigCheck } from './oxlint-config';
import { prettierConfigFindings } from './prettier-config';
import { toolConfigFindings } from './tool-config';
import { tsconfigFindings } from './tsconfig-check';

// Settings decide what every other step measures, so a loosened setting would turn the rest green without checking anything.
export const configStep: Step = {
  key: 'config',
  isInstallNeeded: true,
  title: 'Ayarlar sheriff profilinde (oxlint, prettier, tsconfig, eski araçlar)',
  run: async (app, root) => {
    const [oxlint, prettier, tsconfig, tools] = await Promise.all([
      oxlintConfigCheck(app),
      prettierConfigFindings(app),
      tsconfigFindings(app, root),
      toolConfigFindings(app),
    ]);
    return { findings: [...oxlint.findings, ...prettier, ...tsconfig, ...tools], notes: oxlint.notes };
  },
};
