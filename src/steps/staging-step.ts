import { NUL } from '#src/source/known-names';
import { runCommand } from '#src/source/run-command';
import type { Finding, Step } from '#src/types';

async function changedFiles(root: string, staged: boolean): Promise<string[] | Finding> {
  const argv = ['git', 'diff', '--name-only', '-z', ...(staged ? ['--cached'] : [])];
  const { code, stdout, output } = await runCommand(argv, root);
  if (code !== 0) return { file: '', text: `git diff çalışmadı: ${output.trim()}` };
  return stdout.split(NUL).filter(Boolean);
}

// The check reads the working tree; a file only partly staged would pass here and commit something unchecked.
export const stagingStep: Step = {
  key: 'staging',
  title: 'Commit edilen dosyalar tamamen stage edilmiş (kanca kipi)',
  run: async (_app, root): Promise<Finding[]> => {
    const [staged, unstaged] = await Promise.all([changedFiles(root, true), changedFiles(root, false)]);
    if (!Array.isArray(staged)) return [staged];
    if (!Array.isArray(unstaged)) return [unstaged];
    const partial = staged.filter((path) => unstaged.includes(path));
    return partial.map((file) => ({ file, text: 'dosya kısmen stage edilmiş; denetim çalışma ağacına bakıyor, önce tamamını ekle ya da stash et' }));
  },
};
