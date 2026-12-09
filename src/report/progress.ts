const PROGRESS_PREFIX = 'KARNE_STEP ';

// Karne reads these stderr lines to tick off each step while the check is still running.
export function reportProgress(isEnabled: boolean, payload: Record<string, unknown>): void {
  if (isEnabled) process.stderr.write(`${PROGRESS_PREFIX}${JSON.stringify(payload)}\n`);
}
