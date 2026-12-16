import { HEAD, QUIET, REV_PARSE } from './git-args';
import { GIT } from './known-names';
import { runCommand } from './run-command';

// Null means nothing to check (no commits yet); a string is why git cannot answer.
export type UnpushedRange = string[] | null;

async function succeeds(argv: string[], root: string): Promise<boolean> {
  return (await runCommand(argv, root)).code === 0;
}

// A branch with no commit yet (new or orphan) has nothing to check; a HEAD that is not even a branch name is broken.
async function emptyOrBroken(root: string): Promise<{ problem: string } | null> {
  const { code, output } = await runCommand([GIT, 'symbolic-ref', QUIET, HEAD], root);
  return code === 0 ? null : { problem: `HEAD okunamadı: ${output.trim() || 'dal adı değil'}` };
}

// With an upstream only its missing commits count; without one, whatever no remote has; with no remote at all, everything.
export async function unpushedRange(root: string): Promise<UnpushedRange | { problem: string }> {
  const inside = await runCommand([GIT, REV_PARSE, '--is-inside-work-tree'], root);
  if (inside.code !== 0) return { problem: `git deposu değil ya da git çalışmıyor: ${inside.output.trim()}` };
  // Inside .git or a bare repository git answers `false` and still exits 0; there is no work tree whose commits sheriff could judge.
  if (inside.stdout.trim() !== 'true') return { problem: `git deposu değil: çalışma ağacı yok (${inside.stdout.trim()})` };
  if (!(await succeeds([GIT, REV_PARSE, '--verify', QUIET, HEAD], root))) return emptyOrBroken(root);
  if (await succeeds([GIT, REV_PARSE, '--abbrev-ref', '--symbolic-full-name', '@{u}'], root)) return ['@{u}..HEAD'];
  const remotes = await runCommand([GIT, 'remote'], root);
  if (remotes.code !== 0) return { problem: `git remote çalışmadı: ${remotes.output.trim()}` };
  return remotes.stdout.trim() ? [HEAD, '--not', '--remotes'] : [HEAD];
}
