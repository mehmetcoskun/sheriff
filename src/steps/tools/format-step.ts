import { devNull } from 'node:os';
import { packageBin } from '#src/source/package-bin';
import { projectFiles } from '#src/source/project-files';
import { runCommand } from '#src/source/run-command';
import type { Finding, Step } from '#src/types';
import { matches, tail } from './tool-output';

const PRETTIER_WARNING = /^\[warn\] (\S.*\.\w+)$/;
const NOT_FORMATTED = /(^|\/)(bun\.lockb?|package-lock\.json|yarn\.lock|pnpm-lock\.yaml)$|\.d\.ts$/;
// Long file lists are split so the command line stays well under the system limit.
const FILES_PER_RUN = 200;

function chunks(files: string[]): string[][] {
  return Array.from({ length: Math.ceil(files.length / FILES_PER_RUN) }, (_unused, index) => files.slice(index * FILES_PER_RUN, (index + 1) * FILES_PER_RUN));
}

async function checkChunk(dir: string, files: string[]): Promise<Finding[]> {
  // An app's own .prettierignore could hide files; sheriff's file list already holds the only exclusions.
  const argv = ['bun', packageBin('prettier', 'bin/prettier.cjs'), '--check', '--ignore-unknown', '--ignore-path', devNull, ...files];
  const { code, output } = await runCommand(argv, dir);
  if (code === 0) return [];
  const unformatted = matches(output, PRETTIER_WARNING, (match) => ({ file: match[1] ?? '', text: 'prettier biçiminde değil' }));
  return unformatted.length > 0 ? unformatted : tail(output);
}

export const formatStep: Step = {
  key: 'format',
  title: 'Prettier biçimi (satır 160), uygulamanın tüm dosyaları',
  run: async (app) => {
    const files = (await projectFiles(app)).filter((path) => !NOT_FORMATTED.test(path));
    const results: Finding[] = [];
    for (const chunk of chunks(files)) results.push(...(await checkChunk(app.dir, chunk)));
    return results;
  },
};
