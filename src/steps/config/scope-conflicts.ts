import { getFileInfo } from 'prettier';
import { CACHED, EXCLUDE_STANDARD, IGNORED, LS_FILES } from '#src/source/git-args';
import { GIT, LINTED_FILE, NOT_FORMATTED, NUL } from '#src/source/known-names';
import { projectFiles } from '#src/source/project-files';
import { runCommand } from '#src/source/run-command';
import type { App, Finding } from '#src/types';

// A file one of the tools reads: oxlint's kinds, or one Prettier has a parser for; a forced `.gitkeep` or image is read by neither.
async function isRead(file: string): Promise<boolean> {
  if (LINTED_FILE.test(file)) return true;
  if (NOT_FORMATTED.test(file)) return false;
  const { inferredParser } = await getFileInfo(file, { resolveConfig: false });
  return inferredParser !== null;
}

// A file git tracks although an ignore rule matches it: sheriff checks it, but the app's own oxlint and Prettier skip it, so the two would disagree.
export async function scopeConflictFindings(app: App): Promise<Finding[]> {
  const { stdout } = await runCommand([GIT, LS_FILES, '-z', CACHED, IGNORED, EXCLUDE_STANDARD, '--', '.'], app.dir);
  const checked = new Set(await projectFiles(app));
  const tracked = stdout.split(NUL).filter((file) => checked.has(file));
  const read = await Promise.all(tracked.map(isRead));
  return tracked
    .filter((_file, index) => read[index])
    .map((file) => ({
      file,
      text: "kapsam çelişkisi: git bu dosyayı izliyor ama ignore dışlıyor; yerel lint atlar, sheriff denetler. Dosyayı ignore listesinden çıkar ya da git'ten kaldır",
    }));
}
