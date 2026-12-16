import { spawn } from 'node:child_process';

export type CommandOutput = { code: number; stdout: string; output: string };

const FAILED_TO_START = 127;

export function runCommand(argv: string[], cwd: string, env: Record<string, string> = {}): Promise<CommandOutput> {
  const [command = '', ...args] = argv;
  return new Promise((resolve) => {
    const child = spawn(command, args, { cwd, env: { ...process.env, FORCE_COLOR: '0', NO_COLOR: '1', ...env } });
    const stdout: string[] = [];
    const stderr: string[] = [];
    child.stdout.on('data', (chunk: Buffer) => stdout.push(chunk.toString()));
    child.stderr.on('data', (chunk: Buffer) => stderr.push(chunk.toString()));
    child.on('error', (error) => resolve({ code: FAILED_TO_START, stdout: '', output: String(error) }));
    child.on('close', (code) => resolve({ code: code ?? FAILED_TO_START, stdout: stdout.join(''), output: [...stdout, ...stderr].join('') }));
  });
}
