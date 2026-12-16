import { describe, expect, it } from 'vitest';
import { formatReport } from '#src/report/print-report';
import type { Report } from '#src/types';

const REPORT: Report = {
  root: '/x',
  ranAt: '2026-01-01T00:00:00.000Z',
  projects: ['web', 'repo'],
  paths: { web: '/x/web', repo: '/x' },
  steps: { lint: 'oxlint', i18n: 'i18n', commits: 'commits' },
  results: {
    web: {
      lint: { status: 'fail', count: 1, items: [{ file: 'src/a.ts', line: 3, text: 'bad' }], seconds: 0 },
      i18n: { status: 'na', count: 0, items: [], seconds: 0, reason: 'locales klasörü yok' },
      config: { status: 'pass', count: 0, items: [], seconds: 0, notes: [{ file: '.oxlintrc.json', text: 'istisna: unicorn/no-null = "off" (tüm dosyalar)' }] },
    },
    repo: { commits: { status: 'pass', count: 0, items: [], seconds: 0 } },
  },
};

describe('formatReport', () => {
  it('shows every step by default, with the reason a step does not apply and the app exceptions', () => {
    expect(formatReport(REPORT, false)).toBe(
      '\nweb\n  ✗ lint (1)\n      src/a.ts:3 bad\n  · i18n — locales klasörü yok\n  ✓ config\n      ℹ istisna: unicorn/no-null = "off" (tüm dosyalar)\n\nrepo\n  ✓ commits\n',
    );
  });

  it('shows only failing steps when quiet, and nothing when all pass', () => {
    expect(formatReport(REPORT, true)).toBe('\nweb\n  ✗ lint (1)\n      src/a.ts:3 bad\n');
    expect(formatReport({ ...REPORT, results: { repo: REPORT.results['repo'] ?? {} } }, true)).toBe('');
  });

  it('prints the column after the line, so two findings on one line stay apart', () => {
    const items = [
      { file: 'src/a.tsx', line: 20, column: 61, text: 'sihirli sayı 3' },
      { file: 'src/a.tsx', line: 20, column: 123, text: 'sihirli sayı 3' },
    ];
    const report: Report = { ...REPORT, results: { web: { structure: { status: 'fail', count: 2, items, seconds: 0 } } } };
    expect(formatReport(report, true)).toBe('\nweb\n  ✗ structure (2)\n      src/a.tsx:20:61 sihirli sayı 3\n      src/a.tsx:20:123 sihirli sayı 3\n');
  });

  it('marks a broken tool apart from a rule broken, in every mode (3.3)', () => {
    const toolError = { status: 'fail' as const, count: 1, items: [{ file: '', text: 'araç hatası: tsc çöktü' }], seconds: 0, isToolError: true };
    const report: Report = { ...REPORT, results: { web: { types: toolError } } };
    const expected = '\nweb\n  ⚠ types (1) — araç hatası\n       araç hatası: tsc çöktü\n';
    expect(formatReport(report, false)).toBe(expected);
    expect(formatReport(report, true)).toBe(expected);
  });

  it('keeps every line of a multi-line tool log indented under its finding (inceleme 16 B3.3)', () => {
    const toolError = {
      status: 'fail' as const,
      count: 1,
      items: [{ file: '', text: 'araç hatası: tsc çöktü\nTypeError: x\n    at run' }],
      seconds: 0,
      isToolError: true,
    };
    const report: Report = { ...REPORT, results: { web: { types: toolError } } };
    expect(formatReport(report, true)).toBe('\nweb\n  ⚠ types (1) — araç hatası\n       araç hatası: tsc çöktü\n        TypeError: x\n            at run\n');
  });
});
