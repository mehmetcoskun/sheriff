import { relative } from 'node:path';
import type { App, Step } from '#src/types';
import { gitHookFindings } from './git-hooks';
import { rootManifestFindings } from './root-manifest';

// The repo-level wiring that makes the rules run at all: hooks, the root manifest and its lockfile.
export function setupStep(apps: App[]): Step {
  return {
    key: 'setup',
    title: 'Git kancaları, core.hooksPath ve kök package.json',
    run: async (_app, root) => {
      const isRootApp = apps.some((app) => relative(root, app.dir) === '');
      const [hooks, manifest] = await Promise.all([gitHookFindings(root, apps), isRootApp ? Promise.resolve([]) : rootManifestFindings(root)]);
      return [...hooks, ...manifest];
    },
  };
}
