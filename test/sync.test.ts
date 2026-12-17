import { existsSync } from 'node:fs';
import { chmod, readdir, readFile, rename, rm, stat, symlink, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { appProfile } from '#src/profile/app-profile';
import { sheriffVersion } from '#src/profile/tool-versions';
import { runCommand } from '#src/source/run-command';
import { CLI, linkSheriff, linkTools, makeApp, makeProject, writeProfile } from './fixture';

const TOOLS = ['oxlint', 'oxlint-tsgolint', 'prettier', '@ianvs/prettier-plugin-sort-imports'];
const PINNED = Object.fromEntries(TOOLS.map((name) => [name, sheriffVersion(name)]));

async function project(files: Record<string, string>): Promise<string> {
  const root = await makeProject({
    'package.json': JSON.stringify({ name: 'root', scripts: { check: 'sheriff' } }),
    'api/package.json': JSON.stringify({ name: 'api', devDependencies: { ...PINNED, typescript: '6' } }),
    'api/src/main.ts': 'export const port = 1;\n',
    ...files,
  });
  await linkTools(root);
  await linkSheriff(root);
  return root;
}

const sync = (root: string, ...args: string[]) => runCommand(['bun', CLI, 'sync', ...args], root);

describe('sheriff sync', () => {
  it('shows the changes and writes nothing by default, then writes them once and has nothing left the second time', async () => {
    const root = await project({
      'api/.oxlintrc.json': JSON.stringify({ extends: ['../node_modules/sheriff/oxlint.node.json'], ignorePatterns: ['src/gql/**'] }),
      'api/.prettierrc.mjs': "export { default } from 'sheriff/prettier';\n",
    });
    const shown = await sync(root);
    expect(shown.code).toBe(1);
    expect(shown.stdout).toContain('  .prettierrc.json (yeni)');
    expect(shown.stdout).toContain('  .prettierrc.mjs silinir (yerine .prettierrc.json)');
    expect(shown.stdout).toContain("  $ bun pm pkg set 'scripts.lint=oxlint --type-aware --deny-warnings .'");
    expect(existsSync(join(root, 'api', '.prettierrc.json'))).toBe(false);

    const written = await sync(root, '--write');
    expect(written).toMatchObject({ code: 0 });
    expect(written.stdout).toContain('  ✓ yazıldı');
    expect(existsSync(join(root, 'api', '.prettierrc.mjs'))).toBe(false);
    const oxlint = JSON.parse(await readFile(join(root, 'api', '.oxlintrc.json'), 'utf8'));
    expect(oxlint).toMatchObject({ env: { node: true }, ignorePatterns: ['**/gql/**', '**/*.gen.ts', '**/*.d.ts', '**/*.vue', '**/*.svelte'] });
    expect(oxlint['extends']).toBeUndefined();
    const manifest = JSON.parse(await readFile(join(root, 'api', 'package.json'), 'utf8'));
    expect(manifest.scripts).toEqual({ lint: 'oxlint --type-aware --deny-warnings .', format: 'prettier --write .' });

    const again = await sync(root);
    expect(again).toMatchObject({ code: 0, stdout: 'api\n  ✓ güncel\n' });
  });

  it('writes nothing for an app whose own settings the profile would drop, and names each one', async () => {
    const oxlint = { extends: ['../node_modules/sheriff/oxlint.react.json'], rules: { 'react/incompatible-library': 'off' } };
    const root = await project({
      'api/.oxlintrc.json': JSON.stringify(oxlint),
      'api/.prettierrc.mjs': "import base from 'sheriff/prettier';\nexport default { ...base, semi: false };\n",
      'api/prettier.config.js': 'export default {};\n',
    });
    const { code, stdout } = await sync(root, '--write');
    expect(code).toBe(1);
    expect(stdout).toContain('    - .prettierrc.mjs: semi profilde yok');
    expect(stdout).toContain('    - ikinci ayar kaynağı elle kaldırılmalı: prettier.config.js');
    expect(stdout).toContain('    - .oxlintrc.json: rules.react/incompatible-library = "off"');
    expect(await readFile(join(root, 'api', '.oxlintrc.json'), 'utf8')).toBe(JSON.stringify(oxlint));
    expect(existsSync(join(root, 'api', '.prettierrc.json'))).toBe(false);
  });

  it('pins a tool the app lacks or holds in another version, and keeps the TypeScript the app chose', async () => {
    const root = await project({ 'api/package.json': JSON.stringify({ name: 'api', devDependencies: { oxlint: '^1.0.0', typescript: '~5.9.0' } }) });
    const { stdout } = await sync(root, 'api');
    const tools = TOOLS.map((name) => `${name}@${PINNED[name] ?? ''}`).join(' ');
    expect(stdout).toContain(`  $ bun add -d -E ${tools}\n`);
  });

  it('refuses an unknown flag or app', async () => {
    const root = await project({});
    expect(await sync(root, '--force')).toMatchObject({ code: 2 });
    const unknown = await sync(root, 'web');
    expect(unknown.code).toBe(2);
    expect(unknown.output).toContain('uygulama bulunamadı: web (var olanlar: api)');
  });
});

describe('sheriff sync safety', () => {
  it('writes nothing, not a byte of settings, manifest or lock, while a setting it cannot read as its own stands', async () => {
    const cases: Record<string, string>[] = [
      { 'api/.prettierrc.json': '"./shared.json"', 'api/shared.json': '{"printWidth":66}' },
      { 'api/.oxlintrc.json': '{ "rules": ' },
      { 'api/.oxlintrc.json': JSON.stringify({ ignorePatterns: ['src/generated/**'] }) },
      { 'api/.prettierignore': 'public/vendor/**\nCHANGELOG.md\n' },
      { 'api/src/legacy/.prettierrc': '{}' },
      { 'api/package.json': JSON.stringify({ name: 'api', scripts: { lint: 'oxlint src && tsc --noEmit' }, devDependencies: { ...PINNED, typescript: '6' } }) },
    ];
    const expected = [
      '.prettierrc.json okunamıyor ya da nesne değil (JSON nesnesi değil); içeriği elle taşınmalı',
      '.oxlintrc.json okunamıyor ya da nesne değil (bozuk',
      '.oxlintrc.json: ignorePatterns: "src/generated/**"; sheriff.json ignore\'a taşınmalı',
      ".prettierignore: public/vendor/** profilde yok ve sheriff.json'a taşınsa da bu uygulamada üretilmez (ilk klasörü uygulamada yok); satırı sil",
      'ikinci ayar kaynağı elle kaldırılmalı: src/legacy/.prettierrc',
      'betik lint sheriff\'in değil: "oxlint src && tsc --noEmit" → "oxlint --type-aware --deny-warnings ."; elle değiştirilmeli',
    ];
    for (const [index, files] of cases.entries()) {
      const root = await project({ 'api/bun.lock': '{"lockfileVersion":1}', ...files });
      const names = ['.oxlintrc.json', '.prettierrc.json', '.prettierignore', 'package.json', 'bun.lock'];
      const before = await Promise.all(names.map(async (name) => (existsSync(join(root, 'api', name)) ? readFile(join(root, 'api', name), 'utf8') : null)));
      const { code, stdout } = await sync(root, '--write');
      expect(code).toBe(1);
      expect(stdout).toContain(expected[index]);
      const after = await Promise.all(names.map(async (name) => (existsSync(join(root, 'api', name)) ? readFile(join(root, 'api', name), 'utf8') : null)));
      expect(after).toEqual(before);
    }
  });

  it('moves a tool from another group into devDependencies and pins a missing TypeScript to the version sheriff checks with', async () => {
    const { oxlint = '', ...rest } = PINNED;
    const root = await project({ 'api/package.json': JSON.stringify({ name: 'api', dependencies: { oxlint }, devDependencies: rest }) });
    const { stdout } = await sync(root, 'api');
    expect(stdout).toContain('  $ bun remove oxlint\n');
    expect(stdout).toContain(`  $ bun add -d -E oxlint@${oxlint} typescript@${sheriffVersion('typescript')}\n`);
  });

  it('drops the entity and router overrides it wrote before, and leaves sheriff its own runtime tools', async () => {
    const entity = { files: ['**/*.entity.ts'], rules: { 'import/no-cycle': 'off' } };
    const route = { files: ['**/routes/**'], rules: { 'unicorn/filename-case': 'off' } };
    const root = await project({ 'api/.oxlintrc.json': JSON.stringify({ overrides: [entity, route] }) });
    expect(await sync(root, '--write')).toMatchObject({ code: 0 });
    const { overrides } = JSON.parse(await readFile(join(root, 'api', '.oxlintrc.json'), 'utf8'));
    expect(overrides).not.toContainEqual(entity);
    expect(overrides).not.toContainEqual(route);
    const own = await sync(join(import.meta.dirname, '..'));
    expect(own.stdout).not.toContain('bun remove');
  });

  it('runs bun before it writes a file, so a failed install leaves the settings as they were', async () => {
    const root = await project({ 'api/package.json': JSON.stringify({ name: 'api', devDependencies: { typescript: '6' } }) });
    const env = { BUN_CONFIG_REGISTRY: 'http://127.0.0.1:9/', BUN_INSTALL_CACHE_DIR: join(root, '.bun-cache') };
    const { code, stdout } = await runCommand(['bun', CLI, 'sync', '--write'], root, { env });
    expect(code).toBe(1);
    expect(stdout).toContain('  ✗ bun add');
    expect(existsSync(join(root, 'api', '.oxlintrc.json'))).toBe(false);
  });
});

describe('sheriff sync write safety', () => {
  const offline = (root: string) => ({ BUN_CONFIG_REGISTRY: 'http://127.0.0.1:9/', BUN_INSTALL_CACHE_DIR: join(root, '.bun-cache') });
  const bytes = (root: string, files: string[]) =>
    Promise.all(files.map(async (file) => (existsSync(join(root, file)) ? readFile(join(root, file), 'utf8') : null)));

  it('refuses to write through a symbolic link, so a shared file another app reads is never changed', async () => {
    const root = await project({ 'shared.json': '{"printWidth":66}\n' });
    await symlink('../shared.json', join(root, 'api', '.prettierrc.json'));
    const files = ['shared.json', 'api/package.json', 'api/bun.lock', 'api/.oxlintrc.json'];
    const before = await bytes(root, files);
    const { code, stdout } = await sync(root, '--write');
    expect(code).toBe(1);
    expect(stdout).toContain('.prettierrc.json sembolik bağlantı; sync bağlantının hedefine yazmaz, dosyayı elle gerçek dosyaya çevir');
    expect(await bytes(root, files)).toEqual(before);
  });

  it('puts the manifest and lock back when a later bun command fails after a tool was already removed from its group', async () => {
    // Removing the only package needs no registry, so the removal goes through and the install after it fails.
    const root = await project({ 'api/package.json': JSON.stringify({ name: 'api', dependencies: { oxlint: PINNED['oxlint'] } }) });
    const files = ['api/package.json', 'api/bun.lock', 'bun.lock'];
    const before = await bytes(root, files);
    const { code, stdout } = await runCommand(['bun', CLI, 'sync', '--write'], root, { env: offline(root) });
    expect(code).toBe(1);
    expect(stdout).toContain('  ✗ bun add');
    expect(stdout).toContain('package.json ve bun.lock geri yazıldı');
    expect(await bytes(root, files)).toEqual(before);
    expect(existsSync(join(root, 'api', '.oxlintrc.json'))).toBe(false);
  });
});

describe('sheriff sync and the app’s own ignore lines', () => {
  const ignoreFiles = ['api/.prettierignore', 'api/package.json', 'api/bun.lock', 'bun.lock'];
  const blockedRun = async (ignore: string[], line: string) => {
    const root = await project({
      'sheriff.json': JSON.stringify({ ignore }),
      'api/.prettierignore': `${line}\n`,
      'api/public/a.ts': 'export const a = 1;\n',
      'api/dist/a.ts': 'export const a = 1;\n',
      'api/src/gql/a.ts': 'export const a = 1;\n',
      'api/src/legacy/styles.ts': 'export const styles = 1;\n',
      'api/src/legacy/other.ts': 'export const  other=1\n',
      'api/src/features/public/b.ts': 'export const  b=1\n',
      'api/src/features/surveys/public/c.ts': 'export const  c=1\n',
      'api/build/a.ts': 'export const  a=1\n',
      'api/legacy.ts/a.ts': 'export const  a=1\n',
    });
    const bytes = () => Promise.all(ignoreFiles.map(async (file) => (existsSync(join(root, file)) ? readFile(join(root, file), 'utf8') : null)));
    const before = await bytes();
    const { code, stdout } = await sync(root, '--write');
    return { code, stdout, isUnchanged: JSON.stringify(await bytes()) === JSON.stringify(before) };
  };

  it.each([
    [['src/legacy/file'], 'src/legacy'],
    [['src/legacy/s*'], 'src/legacy'],
    [['src/legacy/**'], 'src/legacy'],
    [['public/**'], 'src/features/public'],
    [['**/public/**'], 'src/features/public'],
    [['public/**'], 'public'],
    [['**/public/**'], 'public'],
    [['public/**'], '/public'],
    [['src/*/public/**'], 'src/**/public'],
    [['**/public/**'], 'src/**/public'],
    [['dist/'], 'dist'],
    [[], 'src/gql'],
    [[], 'src/routeTree.gen.ts'],
    [[], 'bun.lock'],
    [['/build'], 'build'],
    [['**/legacy.ts/**'], 'legacy.ts'],
    [['build/'], '/build'],
  ])('with sheriff.json ignore %j stops at the old line %s, which the generated file does not hold as written', async (ignore, line) => {
    const { code, stdout, isUnchanged } = await blockedRun(ignore, line);
    expect({ code, isUnchanged }).toEqual({ code: 1, isUnchanged: true });
    expect(stdout).toContain(`.prettierignore: ${line} profilde yok; sheriff.json ignore'a aynen taşı ya da satırı sil`);
  });

  it.each(['/coverage', 'generated/x.ts'])(
    'says only to delete %s, which sheriff.json could not bring back here since its first folder is not in the app',
    async (line) => {
      const { code, stdout, isUnchanged } = await blockedRun([], line);
      expect({ code, isUnchanged }).toEqual({ code: 1, isUnchanged: true });
      expect(stdout).toContain(
        `.prettierignore: ${line} profilde yok ve sheriff.json'a taşınsa da bu uygulamada üretilmez (ilk klasörü uygulamada yok); satırı sil`,
      );
    },
  );

  it('reads a line whose first character is not # as a pattern, even when a # follows a space', async () => {
    const { code, stdout, isUnchanged } = await blockedRun([], ' #notes.ts');
    expect({ code, isUnchanged }).toEqual({ code: 1, isUnchanged: true });
    expect(stdout).toContain(".prettierignore:  #notes.ts profilde yok; sheriff.json ignore'a aynen taşı ya da satırı sil");
  });

  it.each(['!src/keep.ts', String.raw`src/\#main.ts`, 'src/{a,b}.ts', 'dist '])('names %s as syntax sheriff.json cannot take, and stops', async (line) => {
    const { code, stdout, isUnchanged } = await blockedRun(['dist'], line);
    expect({ code, isUnchanged }).toEqual({ code: 1, isUnchanged: true });
    expect(stdout).toContain(`.prettierignore: ${line}; Bu sözdizimi sheriff.json'da desteklenmiyor, dışlamayı desteklenen desenlerle elle düzenleyin`);
  });

  it('drops only old lines the generated file holds as written, with CRLF line ends and inner spaces kept', async () => {
    const root = await project({
      'sheriff.json': JSON.stringify({ ignore: ['src/**/public', 'docs/my notes.md'] }),
      'api/.prettierignore': '# old\r\n\r\nsrc/**/public\r\ndocs/my notes.md\r\n**/gql/**\r\n',
      'api/src/features/public/b.ts': 'export const b = 1;\n',
      'api/docs/my notes.md': '# Notes\n',
    });
    const { stdout } = await sync(root);
    expect(stdout).not.toContain('profilde yok');
    expect(stdout).not.toContain('yazılmadı');
  });
});

describe('sheriff sync and the files it leaves or rewrites', () => {
  it('keeps a rewritten file’s permissions', async () => {
    const root = await project({});
    expect((await sync(root, '--write')).code).toBe(0);
    const path = join(root, 'api', '.oxlintrc.json');
    await writeFile(path, JSON.stringify(JSON.parse(await readFile(path, 'utf8'))));
    await chmod(path, 0o600);
    expect((await sync(root, '--write')).code).toBe(0);
    expect((await stat(path)).mode & 0o777).toBe(0o600);
  });

  // macOS's immutable flag lets the old file be read and the temporary one be written, so only the move over it fails.
  it.skipIf(process.platform !== 'darwin')('leaves no temporary file behind when the move over the old file fails', async () => {
    const root = await project({ 'api/.prettierrc.json': '{}\n' });
    const target = join(root, 'api', '.prettierrc.json');
    await runCommand(['chflags', 'uchg', target], root);
    try {
      expect((await sync(root, '--write')).code).not.toBe(0);
      expect((await readdir(join(root, 'api'))).filter((name) => name.includes('.sheriff-'))).toEqual([]);
    } finally {
      await runCommand(['chflags', 'nouchg', target], root);
    }
  });

  it('says nothing of a symbolic link whose file is already what sync would write', async () => {
    const root = await project({});
    expect((await sync(root, '--write')).code).toBe(0);
    await rename(join(root, 'api', '.prettierrc.json'), join(root, 'shared.json'));
    await symlink('../shared.json', join(root, 'api', '.prettierrc.json'));
    expect(await sync(root)).toMatchObject({ code: 0, stdout: 'api\n  ✓ güncel\n' });
  });
});

describe('sheriff sync and a package.json that is a symbolic link', () => {
  const linked = async (manifest: Record<string, unknown>) => {
    const root = await project({ 'shared-package.json': JSON.stringify({ name: 'api', ...manifest }) });
    await rm(join(root, 'api', 'package.json'), { force: true });
    await symlink('../shared-package.json', join(root, 'api', 'package.json'));
    return root;
  };
  const BLOCK = 'package.json sembolik bağlantı; sync bağlantının hedefine yazmaz';

  it('blocks when bun would rewrite it, and leaves the target as it was', async () => {
    const root = await linked({ dependencies: { oxlint: PINNED['oxlint'] } });
    const before = await readFile(join(root, 'shared-package.json'), 'utf8');
    const { code, stdout } = await sync(root, '--write');
    expect(code).toBe(1);
    expect(stdout).toContain(BLOCK);
    expect(await readFile(join(root, 'shared-package.json'), 'utf8')).toBe(before);
  });

  it('blocks when its only change is the dev copy of a peer-only TypeScript', async () => {
    const scripts = { lint: 'oxlint --type-aware --deny-warnings .', format: 'prettier --write .' };
    const root = await linked({ scripts, peerDependencies: { typescript: '^5' }, devDependencies: { ...PINNED } });
    const before = await readFile(join(root, 'shared-package.json'), 'utf8');
    const { code, stdout } = await sync(root, '--write');
    expect(code).toBe(1);
    expect(stdout).toContain(BLOCK);
    expect(await readFile(join(root, 'shared-package.json'), 'utf8')).toBe(before);
  });

  it('says nothing of it when no bun command runs', async () => {
    const scripts = { lint: 'oxlint --type-aware --deny-warnings .', format: 'prettier --write .' };
    const root = await linked({ scripts, devDependencies: { ...PINNED, typescript: '6' } });
    expect((await sync(root)).stdout).not.toContain(BLOCK);
  });
});

describe('sheriff sync and a tool in dependencies and peerDependencies at once', () => {
  it('moves the tool into devDependencies and writes the peer range back, which bun remove takes with it', async () => {
    const { prettier, ...others } = PINNED;
    const root = await project({
      'api/package.json': JSON.stringify({
        name: 'api',
        dependencies: { prettier },
        peerDependencies: { prettier: '^3' },
        devDependencies: { ...others, typescript: '6' },
      }),
    });
    const { stdout } = await sync(root);
    expect(stdout).toContain(
      `  $ bun remove prettier\n  $ bun add -d -E prettier@${prettier}\n  $ bun pm pkg set 'peerDependencies.prettier=^3'\n  $ bun install\n`,
    );
    expect((await sync(root, '--write')).code).toBe(0);
    const manifest = JSON.parse(await readFile(join(root, 'api/package.json'), 'utf8'));
    expect([manifest.dependencies?.prettier, manifest.devDependencies.prettier, manifest.peerDependencies?.prettier]).toEqual([undefined, prettier, '^3']);
    expect((await sync(root)).stdout).toBe('api\n  ✓ güncel\n');
  });
});

describe('sheriff sync and TypeScript only in peerDependencies', () => {
  it('adds the dev copy from the peer range, so the library is checked with a TypeScript its users may have', async () => {
    const root = await project({
      'api/package.json': JSON.stringify({ name: 'api', peerDependencies: { typescript: '^5' }, devDependencies: { ...PINNED } }),
    });
    const { stdout } = await sync(root);
    expect(stdout).toContain("$ bun pm pkg set 'devDependencies.typescript=^5'\n  $ bun install\n");
    expect(stdout).not.toContain('typescript@');
    expect((await sync(root, '--write')).code).toBe(0);
    const manifest = JSON.parse(await readFile(join(root, 'api/package.json'), 'utf8'));
    expect([manifest.devDependencies.typescript, manifest.peerDependencies.typescript]).toEqual(['^5', '^5']);
    expect((await sync(root)).stdout).toBe('api\n  ✓ güncel\n');
  });
});

describe('sheriff sync after an Astro app drops Tailwind', () => {
  it('takes back its own sorter file and plugin entries without blocking', async () => {
    const manifest = (deps: Record<string, string>) =>
      JSON.stringify({ name: 'api', dependencies: { astro: '7.5.1', ...deps }, devDependencies: { ...PINNED, typescript: '6' } });
    const root = await project({ 'api/src/styles/global.css': "@import 'tailwindcss';\n", 'api/src/pages/index.astro': '<p class="flex">x</p>\n' });
    const app = makeApp(join(root, 'api'), { hasReact: false, dependencies: ['astro', 'tailwindcss'] });
    await writeFile(join(app.dir, 'package.json'), manifest({ tailwindcss: '4.3.5' }));
    await writeProfile(app);
    await writeFile(join(app.dir, 'prettier-astro.mjs'), (await appProfile(app)).astroSorter ?? '');
    await writeFile(join(app.dir, 'package.json'), manifest({}));
    const { stdout } = await sync(root);
    expect(stdout).not.toContain('yazılmadı');
    expect(stdout).toContain('  prettier-astro.mjs silinir');
    expect((await sync(root, '--write')).code).toBe(0);
    expect(existsSync(join(app.dir, 'prettier-astro.mjs'))).toBe(false);
  });

  it('never deletes a prettier-astro.mjs whose first line is not the one sync writes', async () => {
    const root = await project({ 'api/src/pages/index.astro': '<p class="flex">x</p>\n' });
    const app = makeApp(join(root, 'api'), { hasReact: false, dependencies: ['astro'] });
    await writeFile(
      join(app.dir, 'package.json'),
      JSON.stringify({ name: 'api', dependencies: { astro: '7.5.1' }, devDependencies: { ...PINNED, typescript: '6' } }),
    );
    const own = '// my own sorter, kept by hand\nexport default {};\n';
    await writeFile(join(app.dir, 'prettier-astro.mjs'), own);
    expect((await sync(root)).stdout).not.toContain('prettier-astro.mjs silinir');
    await sync(root, '--write');
    expect(await readFile(join(app.dir, 'prettier-astro.mjs'), 'utf8')).toBe(own);
  });
});

describe('sheriff sync run from an app folder', () => {
  it('puts the lock of the workspace root back too when a bun command fails', async () => {
    const root = await project({
      'package.json': JSON.stringify({ name: 'root', private: true, workspaces: ['api'] }),
      'api/package.json': JSON.stringify({ name: 'api', dependencies: { oxlint: PINNED['oxlint'] } }),
    });
    const files = ['package.json', 'bun.lock', 'api/package.json', 'api/bun.lock'];
    const before = await Promise.all(files.map(async (file) => (existsSync(join(root, file)) ? readFile(join(root, file), 'utf8') : null)));
    const env = { BUN_CONFIG_REGISTRY: 'http://127.0.0.1:9/', BUN_INSTALL_CACHE_DIR: join(root, '.bun-cache') };
    const { code, stdout } = await runCommand(['bun', CLI, 'sync', '--write'], join(root, 'api'), { env });
    expect(code).toBe(1);
    expect(stdout).toContain('package.json ve bun.lock geri yazıldı');
    expect(await Promise.all(files.map(async (file) => (existsSync(join(root, file)) ? readFile(join(root, file), 'utf8') : null)))).toEqual(before);
  });
});

describe('sheriff sync over an app that is its own git repository', () => {
  it.each([
    ['the root', ''],
    ['the app folder', 'api'],
  ])('run from %s, puts the lock of the workspace root back when a bun command fails', async (_where, start) => {
    const root = await project({
      'package.json': JSON.stringify({ name: 'root', private: true, workspaces: ['api'] }),
      'api/package.json': JSON.stringify({ name: 'api', dependencies: { oxlint: PINNED['oxlint'] } }),
    });
    await runCommand(['git', 'init', '-q'], join(root, 'api'));
    const files = ['package.json', 'bun.lock', 'api/package.json', 'api/bun.lock'];
    const read = () => Promise.all(files.map(async (file) => (existsSync(join(root, file)) ? readFile(join(root, file), 'utf8') : null)));
    const before = await read();
    const env = { BUN_CONFIG_REGISTRY: 'http://127.0.0.1:9/', BUN_INSTALL_CACHE_DIR: join(root, '.bun-cache') };
    const { code, stdout } = await runCommand(['bun', CLI, 'sync', '--write'], join(root, start), { env });
    expect(code).toBe(1);
    expect(stdout).toContain('package.json ve bun.lock geri yazıldı');
    expect(await read()).toEqual(before);
  });
});

describe('sheriff sync when the recovery install itself rewrites the lock', () => {
  it.each([
    ['the root', '', true],
    ['the root', '', false],
    ['the app folder', 'api', true],
    ['the app folder', 'api', false],
  ])('run from %s (folder %j, lock at first: %s), leaves manifest and every lock byte for byte as they were', async (_where, start, hasLock) => {
    const root = await project({
      'package.json': JSON.stringify({ name: 'root', private: true, workspaces: ['api', 'lib'] }),
      'api/package.json': JSON.stringify({ name: 'api' }),
      'lib/package.json': JSON.stringify({ name: 'lib', version: '1.0.0' }),
    });
    await runCommand(['git', 'init', '-q'], join(root, 'api'));
    const env = { BUN_CONFIG_REGISTRY: 'http://127.0.0.1:9/', BUN_INSTALL_CACHE_DIR: join(root, '.bun-cache') };
    if (hasLock) expect((await runCommand(['bun', 'install'], root, { env })).code).toBe(0);
    await writeFile(join(root, 'api/package.json'), JSON.stringify({ name: 'api', dependencies: { lib: 'workspace:*' } }));
    const files = ['package.json', 'bun.lock', 'api/package.json', 'api/bun.lock'];
    const read = () => Promise.all(files.map(async (file) => (existsSync(join(root, file)) ? readFile(join(root, file), 'utf8') : null)));
    const before = await read();
    const { code, stdout } = await runCommand(['bun', CLI, 'sync', '--write'], join(root, start), { env });
    expect(code).toBe(1);
    expect(stdout).toContain('package.json ve bun.lock geri yazıldı');
    expect(await read()).toEqual(before);
  });
});

describe('sheriff sync plan fidelity', () => {
  const manifest = (fields: Record<string, unknown>) => JSON.stringify({ name: 'api', ...fields });

  it.each([
    ['oxlint --type-aware --deny-warnings src --fix', 'a flag after the folders'],
    ['oxlint --type-aware --deny-warnings -c other.json src', 'a config flag'],
    ['oxlint --type-aware --deny-warnings ../shared', 'a folder outside the app'],
    ['oxlint --type-aware --deny-warnings src/**', 'a glob'],
  ])('keeps the app’s own lint script %j (%s) and blocks the write', async (script) => {
    const root = await project({ 'api/package.json': manifest({ devDependencies: { ...PINNED, typescript: '6' }, scripts: { lint: script } }) });
    const { code, stdout } = await sync(root, '--write');
    expect(code).toBe(1);
    expect(stdout).toContain(`betik lint sheriff'in değil: ${JSON.stringify(script)}`);
    expect(JSON.parse(await readFile(join(root, 'api', 'package.json'), 'utf8')).scripts.lint).toBe(script);
  });

  it.each([
    ['oxlint --type-aware --deny-warnings src', {}],
    ['oxlint --type-aware --deny-warnings src test', { 'api/test/main.test.ts': 'export {};\n' }],
    ['oxlint --type-aware --deny-warnings .', { 'api/src/main.ts': '' }],
  ])('replaces the lint script old sheriff wrote for these very folders: %j', async (script, files) => {
    const root = await project({ 'api/package.json': manifest({ devDependencies: { ...PINNED, typescript: '6' }, scripts: { lint: script } }), ...files });
    const { stdout } = await sync(root);
    expect(stdout).not.toContain("sheriff'in değil");
  });

  it.each([
    ['oxlint --type-aware --deny-warnings scripts/custom', { 'api/scripts/custom/run.ts': 'export {};\n' }],
    ['oxlint --type-aware --deny-warnings src', { 'api/test/main.test.ts': 'export {};\n' }],
    ['oxlint --type-aware --deny-warnings src/app', {}],
  ])('keeps a folder script old sheriff could not have written for this app: %j', async (script, files) => {
    const root = await project({ 'api/package.json': manifest({ devDependencies: { ...PINNED, typescript: '6' }, scripts: { lint: script } }), ...files });
    const { code, stdout } = await sync(root, '--write');
    expect(code).toBe(1);
    expect(stdout).toContain(`betik lint sheriff'in değil: ${JSON.stringify(script)}`);
    expect(JSON.parse(await readFile(join(root, 'api', 'package.json'), 'utf8')).scripts.lint).toBe(script);
  });

  it('moves TypeScript out of dependencies with the version the app chose, and leaves a peer dependency alone', async () => {
    const root = await project({ 'api/package.json': manifest({ dependencies: { typescript: '5.9.3' }, devDependencies: PINNED }) });
    const { stdout } = await sync(root);
    expect(stdout).toContain('  $ bun remove typescript');
    expect(stdout).toContain('  $ bun add -d -E typescript@5.9.3');
    const peer = await project({ 'api/package.json': manifest({ peerDependencies: { typescript: '>=5' }, devDependencies: { ...PINNED, typescript: '6' } }) });
    const shown = await sync(peer);
    expect(shown.stdout).not.toContain('bun remove');
    expect(shown.stdout).not.toContain('typescript@');
  });

  it('moves a tool out of dependencies but never out of peerDependencies, where its dev copy is set beside the peer range', async () => {
    const { prettier: _prettier, ...others } = PINNED;
    const root = await project({ 'api/package.json': manifest({ peerDependencies: { prettier: '^3' }, devDependencies: { ...others, typescript: '6' } }) });
    const { stdout } = await sync(root);
    expect(stdout).toContain(`  $ bun pm pkg set devDependencies.prettier=${PINNED['prettier']}\n  $ bun install\n`);
    expect(stdout).not.toContain('bun remove');
    expect(stdout).not.toContain('bun add');
  });
});

describe('sheriff sync block messages', () => {
  it('points a rule turned off for the whole app at lintExceptions', async () => {
    const root = await project({ 'api/.oxlintrc.json': JSON.stringify({ rules: { 'react/incompatible-library': 'off' } }) });
    const { stdout } = await sync(root);
    expect(stdout).toContain(
      '.oxlintrc.json: rules.react/incompatible-library = "off"; uygulamanın tamamında kural kapatılmaz, gerekçeli dosya istisnası olarak sheriff.json#lintExceptions\'a taşınmalı',
    );
  });

  it('says to delete a core rule turned off for the whole app, never to move it to lintExceptions', async () => {
    const root = await project({ 'api/.oxlintrc.json': JSON.stringify({ rules: { 'react/rules-of-hooks': 'off' } }) });
    const { stdout } = await sync(root);
    expect(stdout).toContain('.oxlintrc.json: rules.react/rules-of-hooks = "off"; çekirdek kural kapatılamaz ve istisna olamaz, yerel ayardan sil');
  });

  it('blocks a settings file with comments, which regenerating would drop', async () => {
    const root = await project({ 'api/.oxlintrc.json': '{\n  // why the setting is so\n  "plugins": []\n}\n' });
    const { code, stdout } = await sync(root, '--write');
    expect(code).toBe(1);
    expect(stdout).toContain('.oxlintrc.json yorum içeriyor; sync yorumları korumaz, içeriği elle taşınmalı');
    expect(await readFile(join(root, 'api', '.oxlintrc.json'), 'utf8')).toContain('// why');
  });

  it('blocks an app whose package.json cannot be read', async () => {
    const root = await project({ 'api/package.json': '{ "name": "api", ' });
    const { code, stdout } = await sync(root, '--write');
    expect(code).toBe(1);
    expect(stdout).toContain('package.json okunamıyor ya da nesne değil');
    expect(existsSync(join(root, 'api', '.oxlintrc.json'))).toBe(false);
  });
});

describe('sheriff sync Astro upgrade', () => {
  it('replaces the Astro parser override an earlier sheriff wrote, and still blocks an Astro override of the app’s own', async () => {
    const devDependencies = { ...PINNED, typescript: '6', tailwindcss: '^4.1.0', astro: '^5.0.0' };
    const files = {
      'api/package.json': JSON.stringify({ name: 'api', devDependencies }),
      'api/src/styles/global.css': "@import 'tailwindcss';\n",
    };
    const earlier = { overrides: [{ files: '*.astro', options: { parser: 'astro' } }] };
    const root = await project({ ...files, 'api/.prettierrc.json': JSON.stringify(earlier) });
    const { stdout } = await sync(root);
    expect(stdout).not.toContain('yazılmadı');
    expect(stdout).toContain('prettier-astro.mjs (yeni)');
    const own = { overrides: [{ files: '*.astro', options: { parser: 'astro', printWidth: 100 } }] };
    const blocked = await sync(await project({ ...files, 'api/.prettierrc.json': JSON.stringify(own) }));
    expect(blocked.stdout).toContain('.prettierrc.json: overrides: {"files":"*.astro","options":{"parser":"astro","printWidth":100}}');
  });
});

describe('sheriff sync exception overrides', () => {
  it('keeps the exception override sheriff.json still produces, in any file order, and blocks one it no longer produces', async () => {
    const exception = (files: string[]) => JSON.stringify({ lintExceptions: [{ app: 'api', rule: 'eslint/no-console', files, reason: 'CLI çıktısı' }] });
    const root = await project({ 'sheriff.json': exception(['src/main.ts', 'src/cli.ts']), 'api/src/cli.ts': 'export const cli = 1;\n' });
    const oxlintPath = join(root, 'api', '.oxlintrc.json');
    expect(await sync(root, '--write')).toMatchObject({ code: 0 });
    const oxlint = JSON.parse(await readFile(oxlintPath, 'utf8'));
    const reordered = oxlint.overrides.map((override: { files: string[]; rules: object }) =>
      'eslint/no-console' in override.rules ? { ...override, files: [...override.files].reverse() } : override,
    );
    await writeFile(oxlintPath, JSON.stringify({ ...oxlint, overrides: reordered }));
    expect(await sync(root, '--write')).toMatchObject({ code: 0 });
    expect(await sync(root)).toMatchObject({ code: 0, stdout: 'api\n  ✓ güncel\n' });
    for (const text of [exception(['src/main.ts']), exception(['src/main.ts', 'src/cli.ts', 'src/extra.ts']), '{}']) {
      await writeFile(join(root, 'sheriff.json'), text);
      const before = await readFile(oxlintPath, 'utf8');
      const { code, stdout } = await sync(root, '--write');
      expect(code).toBe(1);
      expect(stdout).toContain(
        ".oxlintrc.json: sheriff.json'ın üretmediği istisna override'ı: eslint/no-console (src/main.ts, src/cli.ts); korunacaksa gerekçesiyle sheriff.json#lintExceptions'a taşı, bilerek kaldırıldıysa yerel ayardan sil",
      );
      expect(await readFile(oxlintPath, 'utf8')).toBe(before);
    }
  });

  it('never suggests an exception for a core rule turned off by a hand-written override', async () => {
    const oxlint = { overrides: [{ files: ['src/main.ts'], rules: { 'typescript/no-explicit-any': 'off' } }] };
    const root = await project({ 'api/.oxlintrc.json': JSON.stringify(oxlint) });
    const { code, stdout } = await sync(root, '--write');
    expect(code).toBe(1);
    expect(stdout).toContain(
      '.oxlintrc.json: çekirdek kuralı kapatan override: typescript/no-explicit-any (src/main.ts); çekirdek kural istisna olamaz, yerel ayardan sil',
    );
  });
});

describe('sheriff sync version downgrade line', () => {
  const target = PINNED['prettier'] ?? '';
  const newer = '99.0.0';
  const { prettier: _prettier, ...others } = PINNED;
  const app = (prettier: string, group = 'devDependencies') =>
    JSON.stringify({
      name: 'api',
      devDependencies: { ...others, typescript: '6', ...(group === 'devDependencies' ? { prettier } : {}) },
      ...(group === 'devDependencies' ? {} : { [group]: { prettier } }),
    });
  const lock = (version: string) => JSON.stringify({ lockfileVersion: 1, workspaces: {}, packages: { prettier: [`prettier@${version}`, '', {}, 'sha'] } });
  const line = `  prettier sürümü düşüyor: ${newer} → ${target}`;

  it('shows the drop the lock proves before the bun command and does not block', async () => {
    const root = await project({ 'api/package.json': app(`^${newer}`), 'api/bun.lock': lock(newer) });
    const { stdout } = await sync(root);
    expect(stdout).toContain(`${line}\n  $ bun add -d -E prettier@${target}`);
    expect(stdout).not.toContain('yazılmadı');
  });

  it('reads the lock of the workspace root when the app has none', async () => {
    const root = await project({ 'api/package.json': app(`^${newer}`), 'bun.lock': lock(newer) });
    expect((await sync(root)).stdout).toContain(line);
  });

  it('reads the app’s own copy in a workspace lock before the hoisted one of another workspace', async () => {
    const hoisted = JSON.stringify({
      lockfileVersion: 1,
      workspaces: {},
      packages: { prettier: ['prettier@1.0.0', '', {}, 'sha'], 'api/prettier': [`prettier@${newer}`, '', {}, 'sha'] },
    });
    const root = await project({ 'api/package.json': app(`^${newer}`), 'bun.lock': hoisted });
    expect((await sync(root)).stdout).toContain(line);
  });

  it('takes an exact manifest version as proof only without a lock', async () => {
    const root = await project({ 'api/package.json': app(newer) });
    expect((await sync(root)).stdout).toContain(line);
  });

  it.each([
    ['a range without a lock', () => ({ 'api/package.json': app(`^${newer}`) })],
    ['an alias', () => ({ 'api/package.json': app(`npm:prettier@${newer}`) })],
    ['the same version moved from another group', () => ({ 'api/package.json': app(target, 'dependencies') })],
    ['an older version', () => ({ 'api/package.json': app('3.0.0') })],
    [
      'a package only another package brings in, the app does not declare it',
      () => ({ 'api/package.json': JSON.stringify({ name: 'api', devDependencies: { ...others, typescript: '6' } }), 'api/bun.lock': lock(newer) }),
    ],
  ])('says nothing for %s', async (_case, files) => {
    const root = await project(files());
    expect((await sync(root)).stdout).not.toContain('sürümü düşüyor');
  });
});
