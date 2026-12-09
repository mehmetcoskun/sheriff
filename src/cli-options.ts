export type CliOptions = { isJson: boolean; isQuiet: boolean; only: string | null };

export function parseOptions(args: string[]): CliOptions {
  return {
    isJson: args.includes('--json'),
    isQuiet: args.includes('--quiet'),
    only: args.find((arg) => !arg.startsWith('--')) ?? null,
  };
}
