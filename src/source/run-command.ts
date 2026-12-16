import { spawn } from 'node:child_process';
import { availableParallelism } from 'node:os';
import { limiter } from './limiter';

export type CommandOutput = { code: number; stdout: string; output: string };

const FAILED_TO_START = 127;
const MS_PER_MINUTE = 60_000;
const DEFAULT_TIMEOUT_MINUTES = 10;
// `SHERIFF_TOOL_TIMEOUT_MINUTES=20` gives a slow machine more time; the default stops a hung tool long before CI would.
const TIMEOUT_VARIABLE = 'SHERIFF_TOOL_TIMEOUT_MINUTES';
const CLOSE_GRACE_MS = 5000;
// The exit codes a shell gives a run stopped by these signals (128 + the signal number).
const SIGNAL_EXIT = { SIGINT: 130, SIGTERM: 143 };

type CommandOptions = { env?: Record<string, string>; input?: string; timeoutMs?: number };

// A tool that runs past its time is a tool error: the step shows it as one finding instead of hanging the run.
export class ToolTimeout extends Error {}

// Every app runs its tools at once; the queue keeps as many going as the machine has cores, so a large repository does not starve them all.
const processes = limiter(availableParallelism());

function defaultTimeout(): number {
  const minutes = Number(process.env[TIMEOUT_VARIABLE]);
  return (Number.isFinite(minutes) && minutes > 0 ? minutes : DEFAULT_TIMEOUT_MINUTES) * MS_PER_MINUTE;
}

// Process groups still running; a run that ends or is interrupted takes them down, since a group of its own no longer hears the terminal's Ctrl-C.
const groups = new Set<number>();
let isGuarded = false;

function killGroup(pid: number): void {
  try {
    process.kill(-pid, 'SIGKILL');
  } catch {
    // The group is already gone.
  }
}

function guardGroups(): void {
  if (isGuarded) return;
  isGuarded = true;
  process.once('exit', () => groups.forEach(killGroup));
  for (const signal of ['SIGINT', 'SIGTERM'] as const)
    process.once(signal, () => {
      groups.forEach(killGroup);
      process.exit(SIGNAL_EXIT[signal]);
    });
}

function started(argv: string[], cwd: string, options: CommandOptions): Promise<CommandOutput> {
  const [command = '', ...args] = argv;
  const timeoutMs = options.timeoutMs ?? defaultTimeout();
  guardGroups();
  return new Promise((resolve, reject) => {
    const stdin = options.input === undefined ? 'ignore' : 'pipe';
    // A group of its own, so a timeout stops the workers and shells a tool starts too, not only the tool.
    const child = spawn(command, args, {
      cwd,
      detached: true,
      env: { ...process.env, FORCE_COLOR: '0', NO_COLOR: '1', ...options.env },
      stdio: [stdin, 'pipe', 'pipe'],
    });
    const pid = child.pid;
    if (pid !== undefined) groups.add(pid);
    // A command may exit before reading its input; the exit code already says what happened.
    child.stdin?.on('error', () => undefined);
    child.stdin?.end(options.input);
    // Both streams go into one log as they arrive, so an error reads beside the line that led to it.
    const stdout: string[] = [];
    const output: string[] = [];
    // A character split across two chunks (`ü` is two bytes) is decoded whole, not as two replacement marks.
    child.stdout?.setEncoding('utf8');
    child.stderr?.setEncoding('utf8');
    child.stdout?.on('data', (chunk: string) => {
      stdout.push(chunk);
      output.push(chunk);
    });
    child.stderr?.on('data', (chunk: string) => output.push(chunk));
    let timedOut: ToolTimeout | null = null;
    let grace: NodeJS.Timeout | undefined;
    const finish = (code: number | null): void => {
      clearTimeout(timer);
      clearTimeout(grace);
      if (pid !== undefined) groups.delete(pid);
      if (timedOut) reject(timedOut);
      else resolve({ code: code ?? FAILED_TO_START, stdout: stdout.join(''), output: output.join('') });
    };
    const timer = setTimeout(() => {
      timedOut = new ToolTimeout(`${argv.join(' ')} ${String(timeoutMs / MS_PER_MINUTE)} dakikada bitmedi (zaman aşımı)`);
      if (pid !== undefined) killGroup(pid);
      // The queue place is given back once the group has closed its output; one that escaped the group is cut off after a grace period.
      grace = setTimeout(() => {
        child.stdout?.destroy();
        child.stderr?.destroy();
        finish(null);
      }, CLOSE_GRACE_MS);
    }, timeoutMs);
    child.on('error', (error) => {
      clearTimeout(timer);
      if (pid !== undefined) groups.delete(pid);
      resolve({ code: FAILED_TO_START, stdout: '', output: String(error) });
    });
    child.on('close', finish);
  });
}

export function runCommand(argv: string[], cwd: string, options: CommandOptions = {}): Promise<CommandOutput> {
  return processes(() => started(argv, cwd, options));
}
