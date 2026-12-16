import { spawn } from 'node:child_process';

export type CommandOutput = { code: number; stdout: string; output: string };

const FAILED_TO_START = 127;

type CommandOptions = { env?: Record<string, string>; input?: string };

export function runCommand(argv: string[], cwd: string, options: CommandOptions = {}): Promise<CommandOutput> {
  const [command = '', ...args] = argv;
  return new Promise((resolve) => {
    const stdin = options.input === undefined ? 'ignore' : 'pipe';
    const child = spawn(command, args, { cwd, env: { ...process.env, FORCE_COLOR: '0', NO_COLOR: '1', ...options.env }, stdio: [stdin, 'pipe', 'pipe'] });
    // A command may exit before reading its input; the exit code already says what happened.
    child.stdin?.on('error', () => undefined);
    child.stdin?.end(options.input);
    const stdout: string[] = [];
    const stderr: string[] = [];
    child.stdout?.on('data', (chunk: Buffer) => stdout.push(chunk.toString()));
    child.stderr?.on('data', (chunk: Buffer) => stderr.push(chunk.toString()));
    child.on('error', (error) => resolve({ code: FAILED_TO_START, stdout: '', output: String(error) }));
    child.on('close', (code) => resolve({ code: code ?? FAILED_TO_START, stdout: stdout.join(''), output: [...stdout, ...stderr].join('') }));
  });
}
