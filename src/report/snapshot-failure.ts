import { REPO_PROJECT } from '#src/source/known-names';
import type { Report } from '#src/types';

const SNAPSHOT_STEP = 'snapshot';

// A hook that cannot build the commit's snapshot has checked nothing, so it reports one failing step instead of an empty pass.
export function snapshotFailure(root: string, error: Error): Report {
  const text = `commit görüntüsü kurulamadı, hiçbir denetim çalışmadı: ${error.message}`;
  return {
    root,
    ranAt: new Date().toISOString(),
    projects: [REPO_PROJECT],
    paths: { [REPO_PROJECT]: root },
    steps: { [SNAPSHOT_STEP]: 'Kanca kipi: commit edilecek dosyaların görüntüsü' },
    results: { [REPO_PROJECT]: { [SNAPSHOT_STEP]: { status: 'fail', count: 1, items: [{ file: '', text }], seconds: 0 } } },
  };
}
