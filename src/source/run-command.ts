import { spawn } from 'node:child_process';
import { availableParallelism } from 'node:os';
import { limiter } from './limiter';

export type CommandOutput = { code: number; stdout: string; output: string };

const FAILED_TO_START = 127;
const MS_PER_MINUTE = 60_000;
const DEFAULT_TIMEOUT_MINUTES = 10;
// `SHERIFF_TOOL_TIMEOUT_MINUTES=20` gives a slow machine more time; the default stops a hung tool long before CI would.
const TIMEOUT_VARIABLE = 'SHERIFF_TOOL_TIMEOUT_MINUTES';

type CommandOptions = { env?: Record<string, string>; input?: string; timeoutMs?: number };

// A tool that runs past its time is a tool error: the step shows it as one finding instead of hanging the run.
export class ToolTimeout extends Error {}

// Every app runs its tools at once; the queue keeps as many going as the machine has cores, so a large repository does not starve them all.
const processes = limiter(availableParallelism());

function defaultTimeout(): number {
  const minutes = Number(process.env[TIMEOUT_VARIABLE]);
  return (Number.isFinite(minutes) && minutes > 0 ? minutes : DEFAULT_TIMEOUT_MINUTES) * MS_PER_MINUTE;
}

function started(argv: string[], cwd: string, options: CommandOptions): Promise<CommandOutput> {
  const [command = '', ...args] = argv;
  const timeoutMs = options.timeoutMs ?? defaultTimeout();
  return new Promise((resolve, reject) => {
    const stdin = options.input === undefined ? 'ignore' : 'pipe';
    const child = spawn(command, args, { cwd, env: { ...process.env, FORCE_COLOR: '0', NO_COLOR: '1', ...options.env }, stdio: [stdin, 'pipe', 'pipe'] });
    // A command may exit before reading its input; the exit code already says what happened.
    child.stdin?.on('error', () => undefined);
    child.stdin?.end(options.input);
    // Both streams go into one log as they arrive, so an error reads beside the line that led to it.
    const stdout: string[] = [];
    const output: string[] = [];
    child.stdout?.on('data', (chunk: Buffer) => {
      stdout.push(chunk.toString());
      output.push(chunk.toString());
    });
    child.stderr?.on('data', (chunk: Buffer) => output.push(chunk.toString()));
    const timer = setTimeout(() => {
      child.kill('SIGKILL');
      reject(new ToolTimeout(`${argv.join(' ')} ${String(timeoutMs / MS_PER_MINUTE)} dakikada bitmedi (zaman aşımı)`));
    }, timeoutMs);
    child.on('error', (error) => {
      clearTimeout(timer);
      resolve({ code: FAILED_TO_START, stdout: '', output: String(error) });
    });
    child.on('close', (code) => {
      clearTimeout(timer);
      resolve({ code: code ?? FAILED_TO_START, stdout: stdout.join(''), output: output.join('') });
    });
  });
}

export function runCommand(argv: string[], cwd: string, options: CommandOptions = {}): Promise<CommandOutput> {
  return processes(() => started(argv, cwd, options));
}
