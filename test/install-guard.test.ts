import { mkdir } from 'node:fs/promises';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { runChecks } from '#src/run-checks';
import { isInstalled } from '#src/source/app-bin';
import { makeApp, makeProject } from './fixture';

const OPTIONS = { isJson: true, isQuiet: true, isHook: false, only: 'web' };
const TOOL_STEPS = ['types', 'lint', 'booleans', 'unused', 'tests'];

async function webProject(): Promise<string> {
  return makeProject({
    'web/package.json': `${JSON.stringify({ name: 'web', devDependencies: { typescript: '5', vitest: '3' } }, null, 2)}\n`,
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
    expect(web['packages']?.items[0]).toEqual({ file: 'package.json', text: 'bağımlılıklar kurulu değil: bun install' });
    expect(JSON.stringify(web['config']?.items)).not.toContain('kurulu değil');
  });

  it('counts a node_modules hoisted to the root, and an app without dependencies as installed', async () => {
    const root = await webProject();
    const app = makeApp(join(root, 'web'), { dependencies: ['typescript'] });
    expect(isInstalled(app, root)).toBe(false);
    expect(isInstalled({ ...app, dependencies: [] }, root)).toBe(true);
    await mkdir(join(root, 'node_modules'));
    expect(isInstalled(app, root)).toBe(true);
    expect(isInstalled(app, join(root, 'web'))).toBe(false);
  });
});
