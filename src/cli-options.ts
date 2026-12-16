export type CliOptions = { isJson: boolean; isQuiet: boolean; only: string | null };

const KNOWN_FLAGS = new Set(['--json', '--quiet']);

export class UsageError extends Error {}

// A mistyped flag or app name must stop the run, or a narrower check would pass as the whole one.
export function parseOptions(args: string[]): CliOptions {
  const unknown = args.filter((arg) => arg.startsWith('-') && !KNOWN_FLAGS.has(arg));
  if (unknown.length > 0) throw new UsageError(`bilinmeyen seçenek: ${unknown.join(', ')}`);
  const names = args.filter((arg) => !arg.startsWith('-'));
  if (names.length > 1) throw new UsageError(`tek uygulama adı verilebilir: ${names.join(', ')}`);
  return { isJson: args.includes('--json'), isQuiet: args.includes('--quiet'), only: names[0] ?? null };
}

export function checkAppName(only: string | null, names: string[]): void {
  if (only !== null && !names.includes(only)) throw new UsageError(`uygulama bulunamadı: ${only} (var olanlar: ${names.join(', ')})`);
}
