import { chmod, mkdir, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { runChecks } from '#src/run-checks';
import { missingDependencies } from '#src/source/app-bin';
import { makeApp, makeProject } from './fixture';

const OPTIONS = { isJson: true, isQuiet: true, isHook: false, only: 'web' };
const UNREADABLE = 0o000;
const TOOL_STEPS = ['config', 'types', 'lint', 'format', 'booleans', 'unused', 'tests'];

async function webProject(): Promise<string> {
  return makeProject({
    'web/package.json': `${JSON.stringify({ name: 'web', devDependencies: { typescript: '5', vitest: '3' }, peerDependencies: { react: '19' } }, null, 2)}\n`,
    'web/tsconfig.json': '{ "compilerOptions": { "strict": true } }\n',
    'web/src/a.ts': "export const a = 'x';\n",
    'web/src/a.test.ts': "import { it } from 'vitest';\n\nit('runs', () => {});\n",
  });
}

describe('an app whose dependencies are not installed', () => {
  it('gets one packages finding and its tool steps are not applicable', async () => {
    const root = await webProject();
    const app = makeApp(join(root, 'web'), { dependencies: ['typescript', 'vitest'] });
    const report = await runChecks({ repo: root, apps: root }, { apps: [app], problems: [] }, OPTIONS);
    const web = report.results['web'] ?? {};
    expect(TOOL_STEPS.map((key) => web[key]?.reason)).toEqual(TOOL_STEPS.map(() => 'bağımlılıklar kurulu değil: bun install'));
    expect(web['packages']?.items[0]).toEqual({ file: 'package.json', text: 'bağımlılıklar kurulu değil: bun install (eksik: typescript, vitest)' });
  });

  it('asks each declared package to resolve, so a foreign root node_modules or a partial install is not enough', async () => {
    const root = await webProject();
    const web = join(root, 'web');
    const install = async (dir: string, name: string): Promise<void> => {
      await mkdir(join(dir, 'node_modules', name), { recursive: true });
      await writeFile(join(dir, 'node_modules', name, 'package.json'), JSON.stringify({ version: name === 'typescript' ? '5.4.0' : '3.2.0' }));
    };
    await install(root, 'sheriff');
    expect(missingDependencies(web, root)).toEqual(['typescript', 'vitest']);
    await install(web, 'typescript');
    expect(missingDependencies(web, root)).toEqual(['vitest']);
    await install(root, 'vitest');
    expect(missingDependencies(web, root)).toEqual([]);
    await writeFile(join(root, 'node_modules', 'vitest', 'package.json'), JSON.stringify({ version: '2.1.0' }));
    expect(missingDependencies(web, root)).toEqual(['vitest (kurulu 2.1.0, istenen 3)']);
    await writeFile(join(root, 'node_modules', 'vitest', 'package.json'), '{ broken');
    expect(missingDependencies(web, root)).toEqual(['vitest (bozuk kurulum)']);
    await writeFile(join(root, 'node_modules', 'vitest', 'package.json'), JSON.stringify({ version: '3.0.0-beta.1' }));
    expect(missingDependencies(web, root)).toEqual(['vitest (kurulu 3.0.0-beta.1, istenen 3)']);
    expect(missingDependencies(web, web)).toEqual(['vitest']);
  });
});

describe('install guard: ranges outside semver, pre-releases and unreadable manifests', () => {
  it('only asks a workspace package to be there, takes a pre-release its range names, and reports an unreadable manifest', async () => {
    const manifest = { name: 'web', dependencies: { shared: 'workspace:*', beta: '^1.0.0-beta.0', locked: '1' } };
    const root = await makeProject({
      'web/package.json': JSON.stringify(manifest),
      'node_modules/shared/package.json': JSON.stringify({ name: 'shared' }),
      'node_modules/beta/package.json': JSON.stringify({ version: '1.0.0-beta.2' }),
      'node_modules/locked/package.json': JSON.stringify({ version: '1.0.0' }),
    });
    const web = join(root, 'web');
    expect(missingDependencies(web, root)).toEqual([]);
    await chmod(join(root, 'node_modules', 'locked', 'package.json'), UNREADABLE);
    expect(missingDependencies(web, root)).toEqual(['locked (package.json okunamadı: EACCES)']);
  });
});
