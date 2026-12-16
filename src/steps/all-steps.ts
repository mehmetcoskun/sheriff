import type { Step } from '#src/types';
import { duplicatesStep } from './duplicates-step';
import { i18nStep } from './i18n/i18n-step';
import { commitsStep, privateNotesStep } from './repo-steps';
import { structureStep } from './structure/structure-step';
import { lintStep } from './tools/lint-step';
import { testsStep } from './tools/tests-step';
import { formatStep, packagesStep } from './tools/tool-steps';
import { typesStep } from './tools/types-step';
import { unusedStep } from './unused-step';

export const APP_STEPS: Step[] = [packagesStep, typesStep, lintStep, formatStep, structureStep, duplicatesStep, unusedStep, i18nStep, testsStep];

export const REPO_STEPS: Step[] = [commitsStep, privateNotesStep];
