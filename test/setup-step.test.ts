import { chmod, mkdir, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { runCommand } from '#src/source/run-command';
import { setupStep } from '#src/steps/setup/setup-step';
import type { App } from '#src/types';
import { makeApp, makeProject } from './fixture';

const EXECUTABLE = 0o755;
const ROOT_MANIFEST = JSON.stringify({ name: 'shop', private: true, scripts: { check: 'sheriff' }, devDependencies: { sheriff: 'file:./tool' } });
const PRE_COMMIT = '#!/bin/sh\nexec bun run --silent check --quiet\n';
const COMMIT_MSG = '#!/bin/sh\nbunx sheriff commit-msg "$1"\n';

async function wiredRoot(extra: Record<string, string> = {}): Promise<string> {
  const root = await makeProject({ 'package.json': ROOT_MANIFEST, 'tool/package.json': JSON.stringify({ name: 'sheriff', version: '1.0.0' }), ...extra });
  await mkdir(join(root, '.githooks'));
  await writeFile(join(root, '.githooks', 'pre-commit'), PRE_COMMIT);
  await writeFile(join(root, '.githooks', 'commit-msg'), COMMIT_MSG);
  await Promise.all(['pre-commit', 'commit-msg'].map((hook) => chmod(join(root, '.githooks', hook), EXECUTABLE)));
  await runCommand(['git', 'config', 'core.hooksPath', '.githooks'], root);
  await runCommand(['bun', 'install'], root);
  return root;
}

async function run(root: string, apps: App[]): Promise<string[]> {
  const outcome = await setupStep(apps).run(makeApp(root), root);
  if (!Array.isArray(outcome)) throw new Error('setup always returns findings');
  return outcome.map((finding) => `${finding.file}: ${finding.text}`);
}

describe('setupStep', () => {
  it('passes a root that only wires sheriff in, with both hooks set up', async () => {
    const root = await wiredRoot();
    expect(await run(root, [makeApp(join(root, 'web'))])).toEqual([]);
  });

  it('fails a pre-commit hook that does not run the check', async () => {
    const root = await wiredRoot();
    await writeFile(join(root, '.githooks', 'pre-commit'), '#!/bin/sh\nbun run lint\n');
    expect(await run(root, [])).toEqual(['.githooks/pre-commit: kanca check betiğini çağırmalı']);
  });

  it('requires pre-push once an app has end-to-end tests, and flags a hook that is not executable', async () => {
    const root = await wiredRoot();
    await chmod(join(root, '.githooks', 'commit-msg'), 0o644);
    expect(await run(root, [makeApp(join(root, 'web'), { scripts: { 'test:e2e': 'playwright test' } })])).toEqual([
      '.githooks/commit-msg: kanca çalıştırılabilir değil (chmod +x)',
      '.githooks/pre-push: kanca yok; uçtan uca testleri (test:e2e) çağırmalı',
    ]);
  });

  it('fails a missing hooks path and a root manifest that carries more than sheriff', async () => {
    const root = await wiredRoot();
    await runCommand(['git', 'config', '--unset', 'core.hooksPath'], root);
    const manifest = {
      name: 'shop',
      version: '1',
      scripts: { check: 'sheriff', dev: 'vite' },
      devDependencies: { sheriff: 'file:./tool' },
      dependencies: { react: '19' },
    };
    await writeFile(join(root, 'package.json'), JSON.stringify(manifest));
    expect(await run(root, [])).toEqual([
      '.git/config: core.hooksPath .githooks olmalı (git config core.hooksPath .githooks)',
      'package.json: yalnız name/private/type/workspaces, check betiği ve sheriff olabilir; fazladan: version',
      'package.json: kökte check dışında betik olmaz: dev',
      'package.json: kök bağımlılığı yalnız sheriff olabilir: react',
      'package.json: package.json elle değişmiş ya da bun.lock güncel değil; paketi bun add / bun remove ile kurun.',
    ]);
  });

  it('leaves the manifest of a root that is itself an app to the app steps', async () => {
    const root = await wiredRoot();
    await writeFile(join(root, 'package.json'), JSON.stringify({ name: 'tool', scripts: { build: 'tsc' }, dependencies: { a: '1' } }));
    expect(await run(root, [makeApp(root)])).toEqual([]);
  });
});
