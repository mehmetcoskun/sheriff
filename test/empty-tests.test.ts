import { describe, expect, it } from 'vitest';
import { emptyTestFindings } from '#src/steps/structure/empty-tests';
import { parse } from './fixture';

const linesOf = (path: string, lines: string[]): number[] => emptyTestFindings(parse(path, lines)).map((finding) => finding.line ?? 0);

describe('emptyTestFindings', () => {
  it('fails a test whose body only checks toBeDefined, in every test call form', () => {
    const lines = [
      "it('should be defined', () => { expect(service).toBeDefined(); });",
      "test('arrow body', () => expect(service).toBeDefined());",
      "it.only('modifier', async function () { await expect(load()).toBeDefined(); });",
      "it('one statement only', () => {",
      '  expect(controller).toBeDefined();',
      '});',
    ];
    expect(linesOf('src/a.spec.ts', lines)).toEqual([1, 2, 3, 4]);
  });

  it('passes a test that checks behaviour, uses another matcher or checks more', () => {
    const lines = [
      "it('truthy', () => { expect(service).toBeTruthy(); });",
      "it('not defined', () => { expect(value).not.toBeDefined(); });",
      "it('more', () => { const made = build(); expect(made).toBeDefined(); });",
      "it('two', () => { expect(made).toBeDefined(); expect(made.size).toBe(1); });",
      "it.todo('later');",
      "describe('group', () => { expect(made).toBeDefined(); });",
    ];
    expect(linesOf('src/a.test.ts', lines)).toEqual([]);
  });

  it('looks only at test files: test runner suffixes and test folders', () => {
    const line = ["it('x', () => { expect(made).toBeDefined(); });"];
    expect(linesOf('src/a.ts', line)).toEqual([]);
    expect(linesOf('test/app.e2e-spec.ts', line)).toEqual([1]);
    expect(linesOf('src/__tests__/a.tsx', line)).toEqual([1]);
  });
});
