import { join } from 'node:path';
import { NO_SOURCE_DIRS } from '#src/source/known-names';
import { sourceModeOf } from '#src/source/parse-source';
import { projectFiles } from '#src/source/project-files';
import { readText } from '#src/source/read-text';
import type { App, Finding, Step } from '#src/types';
import { codeLines } from './duplicates/code-lines';
import { findCopies, type CodeFile } from './duplicates/copies';

// Six meaningful lines is where a copy stops being a coincidence and starts being a missing shared piece.
const MIN_CLONE_LINES = 6;
// Code in every script flavour and GraphQL documents are compared with each other; translation files and styles repeat by nature.
const CODE_FILE = /\.([cm]?[jt]sx?|graphql|gql)$/;

async function codeFiles(app: App): Promise<CodeFile[]> {
  // The shared inventory, file by file, so the copy search sees exactly what every other step checks.
  const prefixes = app.sourceDirs.map((dir) => `${dir}/`);
  const paths = (await projectFiles(app)).filter((path) => CODE_FILE.test(path) && prefixes.some((prefix) => path.startsWith(prefix)));
  const mode = sourceModeOf(app);
  return Promise.all(paths.map(async (path) => ({ path, lines: codeLines(path, await readText(join(app.dir, path)), mode) })));
}

export const duplicatesStep: Step = {
  key: 'duplicates',
  title: 'Tekrar eden kod yok (6 satır ve üstü)',
  run: async (app) => {
    if (app.sourceDirs.length === 0) return { reason: NO_SOURCE_DIRS };
    return findCopies(await codeFiles(app), MIN_CLONE_LINES).map(({ at, of, length }): Finding => {
      const other = `${of.file.path}:${of.file.lines[of.index]?.line ?? 0}`;
      return { file: at.file.path, line: at.file.lines[at.index]?.line ?? 0, text: `${length} satır ${other} ile aynı` };
    });
  },
};
