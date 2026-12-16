import type { Step } from '#src/types';
import { configStep } from './config/config-step';
import { duplicatesStep } from './duplicates-step';
import { i18nStep } from './i18n/i18n-step';
import { booleanNamesStep } from './names/boolean-names-step';
import { commitsStep, privateNotesStep } from './repo-steps';
import { repeatedStringsStep } from './strings/repeated-strings-step';
import { structureStep } from './structure/structure-step';
import { formatStep } from './tools/format-step';
import { lintStep } from './tools/lint-step';
import { packagesStep } from './tools/packages-step';
import { testsStep } from './tools/tests-step';
import { typesStep } from './tools/types-step';
import { unusedStep } from './unused-step';

export const APP_STEPS: Step[] = [
  packagesStep,
  configStep,
  typesStep,
  lintStep,
  formatStep,
  structureStep,
  booleanNamesStep,
  repeatedStringsStep,
  duplicatesStep,
  unusedStep,
  i18nStep,
  testsStep,
];

export const REPO_STEPS: Step[] = [commitsStep, privateNotesStep];
