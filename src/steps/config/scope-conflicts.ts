import { CACHED, EXCLUDE_STANDARD, LS_FILES } from '#src/source/git-args';
import { GIT, NUL } from '#src/source/known-names';
import { projectFiles } from '#src/source/project-files';
import { runCommand } from '#src/source/run-command';
import type { App, Finding } from '#src/types';

const IGNORED = '--ignored';

// A file git tracks although an ignore rule matches it: sheriff checks it, but the app's own oxlint and Prettier skip it, so the two would disagree.
export async function scopeConflictFindings(app: App): Promise<Finding[]> {
  const { stdout } = await runCommand([GIT, LS_FILES, '-z', CACHED, IGNORED, EXCLUDE_STANDARD, '--', '.'], app.dir);
  const checked = new Set(await projectFiles(app));
  return stdout
    .split(NUL)
    .filter((file) => checked.has(file))
    .map((file) => ({
      file,
      text: "kapsam çelişkisi: git bu dosyayı izliyor ama ignore dışlıyor; yerel lint atlar, sheriff denetler. Dosyayı ignore listesinden çıkar ya da git'ten kaldır",
    }));
}
