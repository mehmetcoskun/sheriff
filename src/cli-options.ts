export type CliOptions = { isJson: boolean; isQuiet: boolean; isHook: boolean; only: string | null };

const JSON_FLAG = '--json';
const QUIET_FLAG = '--quiet';
const KNOWN_FLAGS = new Set([JSON_FLAG, QUIET_FLAG, '--hook']);

export class UsageError extends Error {}

// A mistyped flag or app name must stop the run, or a narrower check would pass as the whole one.
export function parseOptions(args: string[]): CliOptions {
  const unknown = args.filter((arg) => arg.startsWith('-') && !KNOWN_FLAGS.has(arg));
  if (unknown.length > 0) throw new UsageError(`bilinmeyen seçenek: ${unknown.join(', ')}`);
  const names = args.filter((arg) => !arg.startsWith('-'));
  if (names.length > 1) throw new UsageError(`tek uygulama adı verilebilir: ${names.join(', ')}`);
  // Git exports GIT_INDEX_FILE to its hooks, so a pre-commit run is recognised without the flag.
  const isHook = args.includes('--hook') || process.env['GIT_INDEX_FILE'] !== undefined;
  return { isJson: args.includes(JSON_FLAG), isQuiet: args.includes(QUIET_FLAG), isHook, only: names[0] ?? null };
}

export function checkAppName(only: string | null, names: string[]): void {
  if (only !== null && !names.includes(only)) throw new UsageError(`uygulama bulunamadı: ${only} (var olanlar: ${names.join(', ')})`);
}

const WRITE_FLAG = '--write';

// `sheriff sync [app] [--write]`: shows the changes by default and applies them only when asked.
export function parseSyncOptions(args: string[]): { isWrite: boolean; only: string | null } {
  const unknown = args.filter((arg) => arg.startsWith('-') && arg !== WRITE_FLAG);
  if (unknown.length > 0) throw new UsageError(`bilinmeyen seçenek: ${unknown.join(', ')}`);
  const names = args.filter((arg) => !arg.startsWith('-'));
  if (names.length > 1) throw new UsageError(`tek uygulama adı verilebilir: ${names.join(', ')}`);
  return { isWrite: args.includes(WRITE_FLAG), only: names[0] ?? null };
}
