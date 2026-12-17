import { appProfile, type AppProfile } from '#src/profile/app-profile';
import { PROJECT_CONFIG_FILE } from '#src/source/known-names';
import type { Finding, Step } from '#src/types';
import { localScriptFindings, localToolFindings } from './local-tools';
import { oxlintConfigFindings } from './oxlint-config';
import { astroSorterFindings, prettierConfigFindings } from './prettier-config';
import { scopeConflictFindings } from './scope-conflicts';
import { secondSourceFindings } from './second-sources';
import { toolConfigFindings } from './tool-config';
import { tsconfigFindings } from './tsconfig-check';

// A narrow exception stays in sight: each that stands is a note with its reason, and one that cannot stand is red, never both.
function exceptionResults(profile: AppProfile): { findings: Finding[]; notes: Finding[] } {
  const findings = profile.exceptionProblems.flatMap((entry) => entry.problems);
  const notes = profile.exceptions.map((exception) => `istisna: ${exception.rule} (${exception.files.join(', ')}): ${exception.reason}`);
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
    const exceptions = exceptionResults(profile);
    const results = await Promise.all([
      oxlintConfigFindings(app, profile),
      prettierConfigFindings(app, profile),
      astroSorterFindings(app, profile),
      secondSourceFindings(app),
      scopeConflictFindings(app),
      localToolFindings(app, root, profile),
      localScriptFindings(app, profile),
      tsconfigFindings(app, root),
      toolConfigFindings(app),
    ]);
    return { findings: [...results.flat(), ...exceptions.findings], notes: exceptions.notes };
  },
};
