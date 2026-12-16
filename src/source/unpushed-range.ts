import { runCommand } from './run-command';

// Null means nothing to check (no commits yet); a string is why git cannot answer.
export type UnpushedRange = string[] | null;

async function succeeds(argv: string[], root: string): Promise<boolean> {
  return (await runCommand(argv, root)).code === 0;
}

// With an upstream only its missing commits count; without one, whatever no remote has; with no remote at all, everything.
export async function unpushedRange(root: string): Promise<UnpushedRange | { problem: string }> {
  const inside = await runCommand(['git', 'rev-parse', '--is-inside-work-tree'], root);
  if (inside.code !== 0) return { problem: `git deposu değil ya da git çalışmıyor: ${inside.output.trim()}` };
  if (!(await succeeds(['git', 'rev-parse', '--verify', '--quiet', 'HEAD'], root))) return null;
  if (await succeeds(['git', 'rev-parse', '--abbrev-ref', '--symbolic-full-name', '@{u}'], root)) return ['@{u}..HEAD'];
  const remotes = await runCommand(['git', 'remote'], root);
  return remotes.stdout.trim() ? ['HEAD', '--not', '--remotes'] : ['HEAD'];
}
