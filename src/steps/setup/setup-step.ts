import { relative } from 'node:path';
import type { App, Step } from '#src/types';
import { gitHookFindings } from './git-hooks';
import { rootManifestFindings } from './root-manifest';

// Repo wiring (hooks, root manifest, lockfile) is read where the step runs, the commit's snapshot in hook mode; git settings stay in the repository.
export function setupStep(apps: App[], gitRoot: string): Step {
  return {
    key: 'setup',
    title: 'Git kancaları, core.hooksPath ve kök package.json',
    run: async (_app, root) => {
      const isRootApp = apps.some((app) => relative(root, app.dir) === '');
      const [hooks, manifest] = await Promise.all([gitHookFindings(root, apps, gitRoot), isRootApp ? Promise.resolve([]) : rootManifestFindings(root)]);
      return [...hooks, ...manifest];
    },
  };
}
