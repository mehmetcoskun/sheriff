import { existsSync } from 'node:fs';
import { join } from 'node:path';
import { appProfile } from '#src/profile/app-profile';
import { exceptionProblems } from '#src/profile/core-rules';
import { PROJECT_CONFIG_FILE } from '#src/source/known-names';
import type { App, Finding, Step } from '#src/types';
import { localToolFindings } from './local-tools';
import { oxlintConfigFindings } from './oxlint-config';
import { prettierConfigFindings } from './prettier-config';
import { secondSourceFindings } from './second-sources';
import { toolConfigFindings } from './tool-config';
import { tsconfigFindings } from './tsconfig-check';

// A narrow exception stays in sight: each is a note with its reason, and one that cannot stand is red.
function exceptionResults(app: App): { findings: Finding[]; notes: Finding[] } {
  const findings = app.lintExceptions.flatMap((exception) => [
    ...exceptionProblems(exception),
    ...exception.files.filter((file) => !existsSync(join(app.dir, file))).map((file) => `istisna dosyası yok: ${file}`),
  ]);
  const notes = app.lintExceptions.map((exception) => `istisna: ${exception.rule} (${exception.files.join(', ')}): ${exception.reason}`);
  const asFinding = (text: string): Finding => ({ file: PROJECT_CONFIG_FILE, text });
  return { findings: findings.map(asFinding), notes: notes.map(asFinding) };
}

// Settings decide what every other step measures; the app's own copy must be sheriff's profile, so its local tools agree with the check.
export const configStep: Step = {
  key: 'config',
  isInstallNeeded: true,
  title: 'Ayarlar sheriff profiliyle aynı (oxlint, prettier, yerel araçlar, tsconfig, eski araçlar)',
  run: async (app, root) => {
    const profile = await appProfile(app);
    const exceptions = exceptionResults(app);
    const results = await Promise.all([
      oxlintConfigFindings(app, profile),
      prettierConfigFindings(app, profile),
      secondSourceFindings(app),
      localToolFindings(app, root, profile),
      tsconfigFindings(app, root),
      toolConfigFindings(app),
    ]);
    return { findings: [...results.flat(), ...exceptions.findings], notes: exceptions.notes };
  },
};
