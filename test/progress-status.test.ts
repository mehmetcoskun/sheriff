import { describe, expect, it } from 'vitest';
import { progressStatus } from '#src/run-checks';

describe('progress line for Karne (R12.4)', () => {
  it('counts tool errors apart from violations in a mixed step and carries why a step does not apply', () => {
    const items = [
      { file: 'src/a.ts', text: 'ihlal' },
      { file: '', text: 'araç hatası: tsc çöktü', isToolError: true as const },
    ];
    expect(progressStatus({ status: 'fail', count: 2, items, seconds: 1, isToolError: true })).toEqual({
      status: 'fail',
      count: 2,
      isToolError: true,
      toolErrors: 1,
    });
    expect(progressStatus({ status: 'na', count: 0, items: [], seconds: 0, reason: 'locales klasörü yok' })).toEqual({
      status: 'na',
      count: 0,
      reason: 'locales klasörü yok',
    });
    expect(progressStatus({ status: 'pass', count: 0, items: [], seconds: 0 })).toEqual({ status: 'pass', count: 0 });
  });
});
