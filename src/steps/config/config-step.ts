import type { Step } from '#src/types';
import { oxlintConfigCheck } from './oxlint-config';

// Settings decide what every other step measures, so a loosened setting would turn the rest green without checking anything.
export const configStep: Step = {
  key: 'config',
  title: 'Ayarlar sheriff profilinde',
  run: async (app) => oxlintConfigCheck(app),
};
