import { describe, expect, it } from 'vitest';
import { duplicatesStep } from '#src/steps/duplicates-step';
import { findingsOf, makeApp, makeProject } from './fixture';

const IMPORTS = Array.from({ length: 8 }, (_unused, index) => `import { helperNumber${index}, otherHelper${index} } from './helpers-${index}';`);
const BODY = [
  'export function total(items: { price: number; count: number }[]): number {',
  '  let sum = 0;',
  '  for (const item of items) {',
  '    sum += item.price * item.count;',
  '    if (sum > 1000) sum -= item.count;',
  '  }',
  '  return sum + items.length;',
  '}',
];

describe('duplicatesStep', () => {
  it('drops clones that are only matching import lists', async () => {
    const dir = await makeProject({
      'src/first.ts': [...IMPORTS, 'export const first = 1;'].join('\n'),
      'src/second.ts': [...IMPORTS, 'export const second = 2;'].join('\n'),
    });
    expect(await duplicatesStep.run(makeApp(dir), dir)).toEqual([]);
  });

  it('reports a real copied block', async () => {
    const dir = await makeProject({ 'src/first.ts': BODY.join('\n'), 'src/second.ts': ['export const offset = 3;', ...BODY].join('\n') });
    const findings = findingsOf(await duplicatesStep.run(makeApp(dir), dir));
    expect(findings).toHaveLength(1);
    expect(findings[0]?.text).toMatch(/satır src\/(first|second)\.ts:\d+ ile aynı/);
  });

  it('compares only the shared inventory: a copy in an ignored or untracked-ignored file is not a clone', async () => {
    const dir = await makeProject({
      'src/first.ts': BODY.join('\n'),
      'src/legacy/old.ts': BODY.join('\n'),
      'src/build/out.ts': BODY.join('\n'),
      '.gitignore': 'src/build/\n',
    });
    expect(await duplicatesStep.run(makeApp(dir, { ignore: ['src/legacy/**'] }), dir)).toEqual([]);
  });
});

describe('duplicatesStep meaningful lines (2.17)', () => {
  const SHORT = [
    'export function pick(a: number) {',
    '  const b = a + 1;',
    '  const c = b * 2;',
    '  const d = c - a;',
    '  const e = d / b;',
    '  return d + b + c + e;',
    '}',
  ];

  it('catches a copy of exactly six short lines that jscpd’s own token threshold would miss', async () => {
    const dir = await makeProject({ 'src/first.ts': SHORT.join('\n'), 'src/second.ts': ['export const x = 0;', ...SHORT].join('\n') });
    expect(findingsOf(await duplicatesStep.run(makeApp(dir), dir)).map((finding) => finding.text)).toEqual([
      expect.stringMatching(/^6 satır src\/(first|second)\.ts:\d+ ile aynı$/),
    ]);
  });

  it('does not count blank, comment, import or closing lines toward the six', async () => {
    const padded = ["import { a } from './a';", "import { b } from './b';", ...SHORT.slice(0, 2), '', '  // note', '  {', '  }', ...SHORT.slice(4)];
    const dir = await makeProject({ 'src/first.ts': padded.join('\n'), 'src/second.ts': ['export const x = 0;', ...padded].join('\n') });
    expect(await duplicatesStep.run(makeApp(dir), dir)).toEqual([]);
  });

  it('joins the pieces jscpd splits at a token that differs inside a shared line', async () => {
    // Each piece alone holds five code lines (blank lines and the lone brace do not count); joined they hold nine.
    const head = ['export function total(rows: number[]) {', '', '  const v0 = rows[0] ?? 0;', '  const v1 = rows[1] ?? 0;', '', '  const v2 = rows[2] ?? 0;'];
    const tail = ['  const w0 = rows[0] ?? 1;', '', '  const w1 = rows[1] ?? 1;', '  const w2 = rows[2] ?? 1;', '  return v0 + w0 + w1 + w2;', '}'];
    const lineWith = (name: string): string => `  const sum = v0 + ${name} + v2;`;
    const dir = await makeProject({
      'src/first.ts': [...head, lineWith('v1'), ...tail].join('\n'),
      'src/second.ts': [...head, lineWith('v2'), ...tail].join('\n'),
    });
    expect(findingsOf(await duplicatesStep.run(makeApp(dir), dir)).map((finding) => finding.text)).toEqual([
      expect.stringMatching(/^9 satır src\/(first|second)\.ts:1 ile aynı$/),
    ]);
  });

  it('compares only code files, not translation or data JSON', async () => {
    const json = JSON.stringify(Object.fromEntries(SHORT.map((line, index) => [`key${String(index)}`, line])), null, 2);
    const dir = await makeProject({ 'src/locales/tr/first.json': json, 'src/locales/tr/second.json': json });
    expect(await duplicatesStep.run(makeApp(dir), dir)).toEqual([]);
  });
});
