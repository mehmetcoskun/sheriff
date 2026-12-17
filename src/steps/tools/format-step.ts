import { rm } from 'node:fs/promises';
import { devNull } from 'node:os';
import { appProfile, PRETTIER_CONFIG } from '#src/profile/app-profile';
import { refereePrettier, writeSetting } from '#src/profile/referee-settings';
import { CONFIG_OPTION } from '#src/profile/setting-keys';
import { ASTRO_FILE } from '#src/source/astro-source';
import { BUN, PRETTIER_PACKAGE } from '#src/source/known-names';
import { packageBin } from '#src/source/package-bin';
import { projectFiles } from '#src/source/project-files';
import { runCommand } from '#src/source/run-command';
import { scratchDir } from '#src/source/scratch-dir';
import type { Finding, Step } from '#src/types';
import { inChunks, matches, tail } from './tool-output';

const PRETTIER_WARNING = /^\[warn\] (\S.*\.\w+)$/;
const ERROR_TAG = '[error] ';
const NOT_FORMATTED = /(^|\/)(bun\.lockb?|package-lock\.json|yarn\.lock|pnpm-lock\.yaml)$|\.d\.ts$/;

// A file name may hold spaces or colons, so it is matched against the files sent rather than guessed from the line.
function unparsedFindings(output: string, files: string[]): Finding[] {
  return output.split('\n').flatMap((line) => {
    const file = files.find((name) => line.startsWith(`${ERROR_TAG}${name}: `));
    return file ? [{ file, text: `prettier okuyamıyor: ${line.slice(`${ERROR_TAG}${file}: `.length)}` }] : [];
  });
}

// Astro files are read with the profile's Astro parser by name, never skipped as unknown: an app without the parser gets a tool error, not a pass.
const OTHER_OPTIONS = ['--ignore-unknown'];

async function checkChunk(dir: string, config: string, files: string[], astroParser: string): Promise<Finding[]> {
  const options = files.some((file) => ASTRO_FILE.test(file)) ? ['--parser', astroParser] : OTHER_OPTIONS;
  // An app's own setting, .prettierignore or .editorconfig could change the result; sheriff's profile and file list decide alone.
  const argv = [
    BUN,
    packageBin(PRETTIER_PACKAGE, 'bin/prettier.cjs'),
    '--check',
    ...options,
    '--no-editorconfig',
    '--ignore-path',
    devNull,
    CONFIG_OPTION,
    config,
    ...files,
  ];
  const { code, output } = await runCommand(argv, dir);
  if (code === 0) return [];
  const unformatted = matches(output, PRETTIER_WARNING, (match) => ({ file: match[1] ?? '', text: 'prettier biçiminde değil' }));
  // A file prettier cannot parse is reported apart from the unformatted ones, so neither hides the other.
  const findings = [...unparsedFindings(output, files), ...unformatted];
  return findings.length > 0 ? findings : tail(output);
}

export const formatStep: Step = {
  key: 'format',
  isInstallNeeded: true,
  title: 'Prettier biçimi (sheriff profili), uygulamanın tüm dosyaları',
  run: async (app) => {
    const files = (await projectFiles(app)).filter((path) => !NOT_FORMATTED.test(path));
    if (files.length === 0) return [{ file: '', text: 'biçimi denetlenecek dosya yok (hepsi ignore edilmiş ya da git dışı)' }];
    const scratch = await scratchDir('sheriff-format-');
    try {
      const profile = await appProfile(app);
      const config = await writeSetting(scratch, PRETTIER_CONFIG, refereePrettier(app, profile));
      const results: Finding[] = [];
      const astro = files.filter((file) => ASTRO_FILE.test(file));
      const others = files.filter((file) => !ASTRO_FILE.test(file));
      for (const chunk of [...inChunks(others), ...inChunks(astro)]) results.push(...(await checkChunk(app.dir, config, chunk, profile.astroParser)));
      return results;
    } finally {
      await rm(scratch, { recursive: true, force: true });
    }
  },
};
