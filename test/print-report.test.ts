import { formatReport } from '#src/report/print-report';
import type { Report } from '#src/types';
import { describe, expect, it } from 'vitest';

const REPORT: Report = {
  root: '/x',
  ranAt: '2026-01-01T00:00:00.000Z',
  projects: ['web', 'repo'],
  paths: { web: '/x/web', repo: '/x' },
  steps: { lint: 'oxlint', i18n: 'i18n', commits: 'commits' },
  results: {
    web: {
      lint: { status: 'fail', count: 1, items: [{ file: 'src/a.ts', line: 3, text: 'bad' }], seconds: 0 },
      i18n: { status: 'na', count: 0, items: [], seconds: 0 },
    },
    repo: { commits: { status: 'pass', count: 0, items: [], seconds: 0 } },
  },
};

describe('formatReport', () => {
  it('shows passing and failing steps by default', () => {
    expect(formatReport(REPORT, false)).toBe('\nweb\n  ✗ lint (1)\n      src/a.ts:3 bad\n\nrepo\n  ✓ commits\n');
  });

  it('shows only failing steps when quiet, and nothing when all pass', () => {
    expect(formatReport(REPORT, true)).toBe('\nweb\n  ✗ lint (1)\n      src/a.ts:3 bad\n');
    expect(formatReport({ ...REPORT, results: { repo: REPORT.results['repo'] ?? {} } }, true)).toBe('');
  });
});
