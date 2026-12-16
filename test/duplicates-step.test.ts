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
