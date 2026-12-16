import { chmod } from 'node:fs/promises';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { runChecks } from '#src/run-checks';
import { limiter } from '#src/source/limiter';
import { runCommand, ToolTimeout } from '#src/source/run-command';
import { EXECUTABLE, makeApp, makeProject } from './fixture';

const SLOW_MS = 20;
const QUICK_TIMEOUT_MS = 200;
const TIMEOUT_VARIABLE = 'SHERIFF_TOOL_TIMEOUT_MINUTES';
// A jest that never finishes on its own.
const HUNG_JEST = '#!/bin/sh\nsleep 30\n';

describe('bounded concurrency and tool timeouts (3.1)', () => {
  it('runs at most the queue size at once, in the order the tasks came', async () => {
    const queue = limiter(2);
    let running = 0;
    let most = 0;
    const order: number[] = [];
    const task = (id: number) => async (): Promise<number> => {
      running += 1;
      most = Math.max(most, running);
      order.push(id);
      await new Promise((resolve) => setTimeout(resolve, SLOW_MS));
      running -= 1;
      return id;
    };
    expect(await Promise.all([1, 2, 3, 4, 5].map((id) => queue(task(id))))).toEqual([1, 2, 3, 4, 5]);
    expect(most).toBe(2);
    expect(order).toEqual([1, 2, 3, 4, 5]);
  });

  it('frees its place when a task fails', async () => {
    const queue = limiter(1);
    await expect(queue(() => Promise.reject(new Error('broken')))).rejects.toThrow('broken');
    expect(await queue(() => Promise.resolve('next'))).toBe('next');
  });

  it('stops a tool that runs past its time as a tool error, and lets one within it finish', async () => {
    await expect(runCommand(['sleep', '5'], '.', { timeoutMs: QUICK_TIMEOUT_MS })).rejects.toBeInstanceOf(ToolTimeout);
    expect(await runCommand(['echo', 'done'], '.', { timeoutMs: QUICK_TIMEOUT_MS * 10 })).toEqual({ code: 0, stdout: 'done\n', output: 'done\n' });
  });

  afterEach(() => {
    Reflect.deleteProperty(process.env, TIMEOUT_VARIABLE);
  });

  it('shows a step whose tool timed out as one tool error', async () => {
    const root = await makeProject({
      'web/package.json': JSON.stringify({ name: 'web', devDependencies: { 'jest-expo': '1' } }),
      'web/src/sum.test.ts': "it('adds', () => {});\n",
      'web/node_modules/jest-expo/package.json': JSON.stringify({ version: '1.0.0' }),
      'web/node_modules/.bin/jest': HUNG_JEST,
    });
    await chmod(join(root, 'web', 'node_modules', '.bin', 'jest'), EXECUTABLE);
    process.env[TIMEOUT_VARIABLE] = '0.01';
    const app = makeApp(join(root, 'web'), { dependencies: ['jest-expo'] });
    const report = await runChecks({ repo: root, apps: root }, { apps: [app], problems: [] }, { isJson: true, isQuiet: true, isHook: false, only: 'web' });
    expect(report.results['web']?.['tests']).toMatchObject({
      status: 'fail',
      count: 1,
      items: [{ file: '', text: expect.stringMatching(/^araç hatası: .*jest.*zaman aşımı/) }],
    });
  });
});
