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

describe('emptyTestFindings: call and body forms', () => {
  it('resolves the test call through modifiers, tables, option objects, returns and parentheses', () => {
    const lines = [
      "it('return', () => { return expect(x).toBeDefined(); });",
      "test('paren', () => (expect(x).toBeDefined()));",
      "it.each([1])('table %i', () => expect(x).toBeDefined());",
      "test('options', { timeout: 100 }, () => expect(x).toBeDefined());",
      "it('resolves', async () => { await expect(load()).resolves.toBeDefined(); });",
      "test.skipIf(isCi)('condition', () => expect(x).toBeDefined());",
      "test('timeout after', () => expect(x).toBeDefined(), 500);",
      "it('rejects', async () => { await expect(fail()).rejects.toBeDefined(); });",
    ];
    // A promise that must resolve or reject is behaviour, not an existence check (R5.2).
    expect(linesOf('src/a.test.ts', lines)).toEqual([1, 2, 3, 4, 6, 7]);
  });

  it('reads an imported alias of expect as expect (review 7)', () => {
    const lines = [
      "import { expect as check, it } from 'vitest';",
      "it('alias', () => check(x).toBeDefined());",
      "it('other', () => verify(x).toBeDefined());",
    ];
    expect(linesOf('src/a.test.ts', lines)).toEqual([2]);
  });

  it('follows an alias of the imported test function and skips calls that are not tests', () => {
    const lines = [
      "import { it as spec } from 'vitest';",
      "spec('alias', () => expect(x).toBeDefined());",
      "test.helper('not a test', () => expect(x).toBeDefined());",
      "function load(it: (name: string, body: () => void) => void) { it('own', () => expect(x).toBeDefined()); }",
    ];
    expect(linesOf('src/a.test.ts', lines)).toEqual([2]);
  });
});
