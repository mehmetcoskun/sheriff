import { chmod, readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { runChecks } from '#src/run-checks';
import { limiter } from '#src/source/limiter';
import { runCommand, ToolTimeout } from '#src/source/run-command';
import { oneToolError, tail } from '#src/steps/tools/tool-output';
import { EXECUTABLE, makeApp, makeProject } from './fixture';

const SLOW_MS = 20;
const QUICK_TIMEOUT_MS = 200;
// Well under the 30 s the worker sleeps and the 5 s grace period: the group really closed.
const CLOSED_WITHIN_MS = 2000;
// 50 × 20 ms: far below the 30 s the worker would live.
const REAP_ATTEMPTS = 50;
const TIMEOUT_VARIABLE = 'SHERIFF_TOOL_TIMEOUT_MINUTES';
// A jest that never finishes on its own.
const HUNG_JEST = '#!/bin/sh\nsleep 30\n';

// A killed process lingers as a zombie until the system reaps it, and a zombie still answers signal 0; it is given a moment.
async function isGone(pid: number): Promise<boolean> {
  for (let attempt = 0; attempt < REAP_ATTEMPTS; attempt += 1) {
    try {
      process.kill(pid, 0);
    } catch {
      return true;
    }
    await new Promise((resolve) => setTimeout(resolve, SLOW_MS));
  }
  return false;
}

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

  it('hands a freed place to the task waiting for it, not to one that arrives meanwhile', async () => {
    const queue = limiter(1);
    let running = 0;
    let most = 0;
    const order: string[] = [];
    const task = (name: string) => async (): Promise<void> => {
      running += 1;
      most = Math.max(most, running);
      order.push(name);
      await new Promise((resolve) => setTimeout(resolve, SLOW_MS));
      running -= 1;
    };
    let open = (): void => undefined;
    const first = queue(() => new Promise<void>((resolve) => (open = resolve)));
    const queued = queue(task('queued'));
    open();
    // The first task ends here; a task arriving now must queue behind the one already waiting.
    await Promise.resolve();
    await Promise.all([first, queued, queue(task('new'))]);
    expect(most).toBe(1);
    expect(order).toEqual(['queued', 'new']);
  });

  it('frees its place when a task fails', async () => {
    const queue = limiter(1);
    await expect(queue(() => Promise.reject(new Error('broken')))).rejects.toThrow('broken');
    expect(await queue(() => Promise.resolve('next'))).toBe('next');
  });

  it('stops every process a timed-out tool started, and only then gives its place back', async () => {
    const dir = await makeProject({});
    const pidFile = join(dir, 'worker.pid');
    const started = performance.now();
    await expect(runCommand(['sh', '-c', `sleep 30 & echo $! > ${pidFile}; wait`], dir, { timeoutMs: QUICK_TIMEOUT_MS })).rejects.toBeInstanceOf(ToolTimeout);
    expect(performance.now() - started).toBeLessThan(CLOSED_WITHIN_MS);
    const worker = Number((await readFile(pidFile, 'utf8')).trim());
    expect(await isGone(worker)).toBe(true);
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
      isToolError: true,
      count: 1,
      items: [{ file: '', text: expect.stringMatching(/^araç hatası: .*jest.*zaman aşımı/) }],
    });
  });
});

describe('tool errors and their log (3.2)', () => {
  it('keeps stdout and stderr in the order they arrive', async () => {
    const script = 'echo one; sleep 0.1; echo two >&2; sleep 0.1; echo three';
    expect((await runCommand(['sh', '-c', script], '.')).output).toBe('one\ntwo\nthree\n');
  });

  it('decodes a character whose bytes arrive in two chunks (review 15)', async () => {
    const split = String.raw`printf '\303'; sleep 0.1; printf '\274\n'`;
    expect(await runCommand(['sh', '-c', split], '.')).toEqual({ code: 0, stdout: 'ü\n', output: 'ü\n' });
  });

  it('shows a tool error as its last lines, each cut short', () => {
    const lines = Array.from({ length: 40 }, (_unused, line) => `line ${String(line)}`);
    const [error] = tail([...lines, 'x'.repeat(400)].join('\n'), 'knip çalışmadı');
    expect(error?.text.split('\n')).toHaveLength(30);
    expect(error?.text.startsWith('araç hatası: knip çalışmadı: line 11')).toBe(true);
    expect(error?.text.endsWith(`${'x'.repeat(300)}…`)).toBe(true);
  });

  it('keeps every diagnostic, even two alike, and one tool error however many runs failed', () => {
    const finding = { file: 'a.ts', line: 1, text: 'prettier biçiminde değil' };
    const errors = [
      { file: '', text: 'araç hatası: first', isToolError: true as const },
      { file: '', text: 'araç hatası: second', isToolError: true as const },
    ];
    expect(oneToolError([finding, ...errors, finding])).toEqual([finding, errors[0], finding]);
  });
});
