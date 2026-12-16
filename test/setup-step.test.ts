import { chmod, mkdir, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { runCommand } from '#src/source/run-command';
import { setupStep } from '#src/steps/setup/setup-step';
import type { App } from '#src/types';
import { EXECUTABLE, makeApp, makeProject } from './fixture';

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
  const outcome = await setupStep(apps, root).run(makeApp(root), root);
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
    expect(await run(root, [])).toEqual(['.githooks/pre-commit: kanca check çalıştırmalı: exec bun run --silent check --quiet']);
  });

  it('fails hooks that only mention the command, swallow its exit code or stop before it', async () => {
    const root = await wiredRoot();
    await writeFile(join(root, '.githooks', 'pre-commit'), '#!/bin/sh\nexit 0\n# bun run check --quiet\n');
    await writeFile(join(root, '.githooks', 'commit-msg'), '#!/bin/sh\nbun run check commit-msg "$1" || true\n');
    expect(await run(root, [])).toEqual([
      '.githooks/pre-commit: kanca check çalıştırmalı: exec bun run --silent check --quiet',
      '.githooks/commit-msg: bun run check commit-msg "$1" || true komutun hatasını yutar; yalnız || exit 1 geçerli',
    ]);
    await writeFile(join(root, '.githooks', 'pre-commit'), '#!/bin/sh\nset -e\nexit 0\nbun run check --quiet\n');
    await writeFile(join(root, '.githooks', 'commit-msg'), COMMIT_MSG);
    expect(await run(root, [])).toEqual(['.githooks/pre-commit: exit komuttan önce kancayı bitirir, komut hiç çalışmaz: exit 0']);
  });

  it('lets other commands run around the check as long as its exit code still stops the commit (R11.2)', async () => {
    const root = await wiredRoot();
    await writeFile(join(root, '.githooks', 'pre-commit'), '#!/bin/sh\nset -e\nbun run lint-staged\nbun run check --quiet\necho bitti\n');
    await writeFile(join(root, '.githooks', 'commit-msg'), '#!/bin/sh\necho "mesaj denetleniyor"\nexec bunx sheriff commit-msg "$1"\n');
    expect(await run(root, [])).toEqual([]);
    await writeFile(join(root, '.githooks', 'pre-commit'), '#!/bin/sh\nbun run check --quiet\necho bitti\n');
    expect(await run(root, [])).toEqual([
      '.githooks/pre-commit: komuttan sonra satır var; kanca son satırın çıkış koduyla biter, komutun hatası yutulur (komut son satır olmalı, set -e ile başlanmalı ya da || exit 1 eklenmeli)',
    ]);
  });

  it('fails a bare sheriff call, which a hook cannot find, and a check script that is not only sheriff', async () => {
    const root = await wiredRoot();
    await writeFile(join(root, '.githooks', 'commit-msg'), '#!/bin/sh\nexec sheriff commit-msg "$1"\n');
    await writeFile(
      join(root, 'package.json'),
      JSON.stringify({ name: 'shop', scripts: { check: 'echo sheriff' }, devDependencies: { sheriff: 'file:./tool' } }),
    );
    const texts = await run(root, []);
    expect(texts).toContain('.githooks/commit-msg: kanca mesajı denetlemeli: exec bun run --silent check commit-msg "$1"');
    expect(texts).toContain('package.json: check betiği yalnız sheriff olmalı ("check": "sheriff")');
  });
});

describe('setupStep pre-push and root', () => {
  it('accepts a pre-push hook running every end-to-end app under set -e, a move to the repo root and a hooks path written as ./.githooks', async () => {
    const root = await wiredRoot();
    const apps = [makeApp(join(root, 'api'), { scripts: { 'test:e2e': 'jest' } }), makeApp(join(root, 'web'), { scripts: { 'test:e2e': 'playwright test' } })];
    const hook = '#!/bin/sh\nset -e\ncd "$(git rev-parse --show-toplevel)"\nbun run --cwd api test:e2e\nbun run --cwd ./web/ test:e2e\n';
    await writeFile(join(root, '.githooks', 'pre-push'), hook);
    await chmod(join(root, '.githooks', 'pre-push'), EXECUTABLE);
    await runCommand(['git', 'config', 'core.hooksPath', './.githooks/'], root);
    expect(await run(root, apps)).toEqual([]);
    await writeFile(join(root, '.githooks', 'pre-push'), '#!/bin/sh\nbun run --cwd api test:e2e\nbun run --cwd web test:e2e\n');
    expect(await run(root, apps)).toEqual([
      '.githooks/pre-push: komuttan sonra satır var; kanca son satırın çıkış koduyla biter, komutun hatası yutulur (komut son satır olmalı, set -e ile başlanmalı ya da || exit 1 eklenmeli)',
    ]);
    await writeFile(join(root, '.githooks', 'pre-push'), '#!/bin/sh\nset -e\nexec bun run --cwd api test:e2e\n');
    expect(await run(root, apps)).toEqual(['.githooks/pre-push: pre-push web uygulamasının uçtan uca testlerini çalıştırmıyor: bun run --cwd web test:e2e']);
  });

  it('fails a command followed by another line, an exec before the end and a move into an app folder', async () => {
    const root = await wiredRoot();
    await writeFile(join(root, '.githooks', 'pre-commit'), '#!/bin/sh\nbun run check\ncd "$(git rev-parse --show-toplevel)"\n');
    await writeFile(join(root, '.githooks', 'commit-msg'), '#!/bin/sh\nset -e\nexec bunx sheriff commit-msg "$1"\nbunx sheriff commit-msg "$1"\n');
    expect(await run(root, [])).toEqual([
      '.githooks/pre-commit: komuttan sonra satır var; kanca son satırın çıkış koduyla biter, komutun hatası yutulur (komut son satır olmalı, set -e ile başlanmalı ya da || exit 1 eklenmeli)',
      '.githooks/commit-msg: exec kancayı bitirir, ardındaki satırlar hiç çalışmaz: exec bunx sheriff commit-msg "$1"',
    ]);
    await writeFile(join(root, '.githooks', 'pre-commit'), '#!/bin/sh\ncd web\nexec bun run check\n');
    await writeFile(join(root, '.githooks', 'commit-msg'), COMMIT_MSG);
    expect(await run(root, [])).toEqual([
      '.githooks/pre-commit: komuttan önce başka klasöre geçiliyor, orada o klasörün check\'i çalışır: cd web (yalnız cd "$(git rev-parse --show-toplevel)")',
    ]);
    await writeFile(join(root, '.githooks', 'pre-commit'), '#!/bin/sh\nset -en\nbun run check\n');
    expect(await run(root, [])).toEqual(['.githooks/pre-commit: set -en komutları çalıştırmaz ya da hatasını yutar']);
    await writeFile(join(root, '.githooks', 'pre-commit'), '#!/bin/sh\nset -e\nset +e\nbun run lint\nbun run check\n');
    expect(await run(root, [])).toEqual(['.githooks/pre-commit: set +e komutları çalıştırmaz ya da hatasını yutar']);
    await writeFile(join(root, '.githooks', 'pre-commit'), '#!/bin/sh\nset -eu -o pipefail\nbun run check\n');
    expect(await run(root, [])).toEqual([]);
  });

  it('requires pre-push once an app has end-to-end tests, and flags a hook that is not executable', async () => {
    const root = await wiredRoot();
    await chmod(join(root, '.githooks', 'commit-msg'), 0o644);
    expect(await run(root, [makeApp(join(root, 'web'), { scripts: { 'test:e2e': 'playwright test' } })])).toEqual([
      '.githooks/commit-msg: kanca çalıştırılabilir değil (chmod +x)',
      '.githooks/pre-push: kanca yok; uçtan uca testleri çalıştırmalı: bun run --cwd <uygulama> test:e2e',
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
      'package.json: kökte check dışında betik olmaz: dev',
      'package.json: kök bağımlılığı yalnız sheriff olabilir: react',
      'package.json: bun.lock ile uyuşmayan bağımlılık (bun add / bun remove ile değiştirip bun install): dependencies.react',
    ]);
  });

  it('leaves metadata free at the root and holds every dependency field to sheriff alone (R11.1)', async () => {
    const root = await wiredRoot();
    const metadata = { version: '1.0.0', description: 'mağaza', license: 'UNLICENSED', packageManager: 'bun@1.3.0', engines: { bun: '>=1.3' } };
    await writeFile(join(root, 'package.json'), JSON.stringify({ ...JSON.parse(ROOT_MANIFEST), ...metadata }));
    expect(await run(root, [])).toEqual([]);
    await writeFile(join(root, 'package.json'), JSON.stringify({ ...JSON.parse(ROOT_MANIFEST), peerDependencies: { react: '19' } }));
    expect(await run(root, [])).toContain('package.json: kök bağımlılığı yalnız sheriff olabilir: react');
  });

  it('fails another lockfile at a root that is not an app', async () => {
    const root = await wiredRoot({ 'yarn.lock': '' });
    expect(await run(root, [])).toEqual(['yarn.lock: yalnız bun.lock kullanılır; yarn.lock kaldırılmalı']);
  });

  it('leaves the manifest of a root that is itself an app to the app steps', async () => {
    const root = await wiredRoot();
    await writeFile(join(root, 'package.json'), JSON.stringify({ name: 'tool', scripts: { build: 'tsc' }, dependencies: { a: '1' } }));
    expect(await run(root, [makeApp(root)])).toEqual([]);
  });
});
