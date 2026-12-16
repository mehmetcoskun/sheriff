import type { Step } from '#src/types';
import { oxlintConfigCheck } from './oxlint-config';
import { prettierConfigFindings } from './prettier-config';

// Settings decide what every other step measures, so a loosened setting would turn the rest green without checking anything.
export const configStep: Step = {
  key: 'config',
  title: 'Ayarlar sheriff profilinde (oxlint, prettier)',
  run: async (app) => {
    const [oxlint, prettier] = await Promise.all([oxlintConfigCheck(app), prettierConfigFindings(app)]);
    return { findings: [...oxlint.findings, ...prettier], notes: oxlint.notes };
  },
};
