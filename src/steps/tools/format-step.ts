import { devNull } from 'node:os';
import { BUN, PRETTIER_PACKAGE } from '#src/source/known-names';
import { packageBin } from '#src/source/package-bin';
import { projectFiles } from '#src/source/project-files';
import { runCommand } from '#src/source/run-command';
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

async function checkChunk(dir: string, files: string[]): Promise<Finding[]> {
  // An app's own .prettierignore could hide files and its .editorconfig could change indentation; sheriff's settings and file list decide alone.
  const argv = [BUN, packageBin(PRETTIER_PACKAGE, 'bin/prettier.cjs'), '--check', '--ignore-unknown', '--no-editorconfig', '--ignore-path', devNull, ...files];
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
  title: 'Prettier biçimi (satır 160), uygulamanın tüm dosyaları',
  run: async (app) => {
    const files = (await projectFiles(app)).filter((path) => !NOT_FORMATTED.test(path));
    if (files.length === 0) return [{ file: '', text: 'biçimi denetlenecek dosya yok (hepsi ignore edilmiş ya da git dışı)' }];
    const results: Finding[] = [];
    for (const chunk of inChunks(files)) results.push(...(await checkChunk(app.dir, chunk)));
    return results;
  },
};
