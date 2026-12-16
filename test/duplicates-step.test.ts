import { describe, expect, it } from 'vitest';
import { duplicatesStep } from '#src/steps/duplicates-step';
import { findCopies, type CodeFile, type Copy } from '#src/steps/duplicates/copies';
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

const texts = async (files: Record<string, string>): Promise<string[]> => {
  const dir = await makeProject(files);
  return findingsOf(await duplicatesStep.run(makeApp(dir), dir)).map((finding) => `${finding.file}:${String(finding.line)} ${finding.text}`);
};
const SIX = [
  '  const v0 = rows[0] ?? 0;',
  '  const v1 = rows[1] ?? 0;',
  '  const v2 = rows[2] ?? 0;',
  '  const v3 = rows[3] ?? 0;',
  '  const v4 = rows[4] ?? 0;',
  '  const v5 = rows[5] ?? 0;',
];
const fn = (name: string, body: string[]): string => [`export function ${name}(rows: number[]) {`, ...body, `  return [rows, '${name}'];`, '}'].join('\n');

describe('duplicatesStep meaningful lines', () => {
  it('catches exactly six identical code lines and points at the first one on both sides', async () => {
    expect(await texts({ 'src/first.ts': fn('first', SIX), 'src/second.ts': ['', fn('second', SIX)].join('\n') })).toEqual([
      'src/second.ts:3 6 satır src/first.ts:2 ile aynı',
    ]);
  });

  it('does not count a line that differs by a literal: five same lines and a sixth that differs is no copy', async () => {
    const other = [...SIX.slice(0, 5), '  const v6 = rows[6] ?? 0;'];
    expect(await texts({ 'src/first.ts': fn('first', SIX), 'src/second.ts': fn('second', other) })).toEqual([]);
  });

  it('does not count blank, comment, import or closing lines toward the six', async () => {
    const padded = (name: string): string =>
      [
        "import { a } from './a';",
        "export { b } from './b';",
        fn(name, [...SIX.slice(0, 2), '', '  /*', '  note one', '  note two', '  */', '  {', '  }', ...SIX.slice(3)]),
      ].join('\n');
    expect(await texts({ 'src/first.ts': padded('first'), 'src/second.ts': padded('second') })).toEqual([]);
  });

  it('counts code sharing its line with a comment', async () => {
    const commented = ['  /* first */ const v0 = rows[0] ?? 0;', ...SIX.slice(1)];
    expect(await texts({ 'src/first.ts': fn('first', commented), 'src/second.ts': fn('second', SIX) })).toEqual([
      'src/second.ts:2 6 satır src/first.ts:2 ile aynı',
    ]);
  });

  it('compares across file types: .ts with .tsx and .js', async () => {
    expect(
      await texts({
        'src/first.ts': fn('first', SIX),
        'src/second.tsx': fn('second', SIX),
        'src/third.js': fn('third', SIX).replace('rows: number[]', 'rows'),
      }),
    ).toEqual(['src/second.tsx:2 6 satır src/first.ts:2 ile aynı', 'src/third.js:2 6 satır src/first.ts:2 ile aynı']);
  });

  it('still finds a copy two files share when a third shares only its start', async () => {
    const seven = [...SIX, '  const v6 = rows[6] ?? 0;'];
    const files = { 'src/alpha.ts': fn('alpha', SIX.slice(0, 5)), 'src/delta.ts': fn('delta', seven), 'src/gamma.ts': fn('gamma', seven) };
    expect(await texts(files)).toEqual(['src/gamma.ts:2 7 satır src/delta.ts:2 ile aynı']);
  });

  it('counts GraphQL selections in templates and documents as lines', async () => {
    const fields = ['accountId', 'name', 'currency', 'enabled', 'lastSyncedAt', 'lastError'];
    const query = (name: string): string => [`  query ${name} {`, '    account {', ...fields.map((field) => `      ${field}`), '    }', '  }'].join('\n');
    const documents = ['export const FIRST = gql`', query('First'), '`;', 'export const SECOND = gql`', query('Second'), '`;'].join('\n');
    expect(await texts({ 'src/documents.ts': documents, 'src/third.graphql': ['# shared', query('Third')].join('\n') })).toEqual([
      'src/documents.ts:15 7 satır src/documents.ts:3 ile aynı',
      'src/third.graphql:3 7 satır src/documents.ts:3 ile aynı',
    ]);
  });

  it('reports a run of repeated lines inside one file once, as its two halves, without overlapping itself', async () => {
    const repeated = Array.from({ length: 14 }, () => '  rows.push(0);');
    expect(await texts({ 'src/first.ts': fn('first', repeated) })).toEqual(['src/first.ts:9 7 satır src/first.ts:2 ile aynı']);
  });

  it('compares only code files, not translation or data JSON', async () => {
    const json = JSON.stringify(Object.fromEntries(SIX.map((line, index) => [`key${String(index)}`, line])), null, 2);
    expect(await texts({ 'src/locales/tr/first.json': json, 'src/locales/tr/second.json': json })).toEqual([]);
  });
});

const total = (local: string, sum: string): string =>
  [
    'export function total(rows: number[]) {',
    '',
    '  const v0 = rows[0] ?? 0;',
    `  const ${local} = rows[1] ?? 0;`,
    '',
    '  const v2 = rows[2] ?? 0;',
    `  const sum = v0 + ${sum} + v2;`,
    '  const w0 = rows[0] ?? 1;',
    '',
    '  const w1 = rows[1] ?? 1;',
    '  const w2 = rows[2] ?? 1;',
    '  return sum + w0 + w1 + w2;',
    '}',
  ].join('\n');
const walker = (previous: string, key: string): string =>
  [
    'export function link(items: Item[]) {',
    `  let ${previous}: Item | null = null;`,
    '  for (const item of items) {',
    `    if (${previous}) ${previous}.${key} = item;`,
    `    item.before = ${previous};`,
    `    ${previous} = item;`,
    '  }',
    `  return ${previous};`,
    '}',
  ].join('\n');

describe('duplicatesStep tokens and local renaming (R8.1)', () => {
  it('joins one copy across a line where only a local is renamed, consistently all through', async () => {
    expect(await texts({ 'src/first.ts': total('v1', 'v1'), 'src/second.ts': total('u1', 'u1') })).toEqual(['src/second.ts:1 9 satır src/first.ts:1 ile aynı']);
  });

  it('does not join across a renaming that is not one to one', async () => {
    expect(await texts({ 'src/first.ts': total('v1', 'v1'), 'src/second.ts': total('v1', 'v2') })).toEqual([]);
  });

  it('takes prev for previous as the same code, but not a different property name', async () => {
    expect(await texts({ 'src/first.ts': walker('previous', 'after'), 'src/second.ts': walker('prev', 'after') })).toEqual([
      'src/second.ts:1 7 satır src/first.ts:1 ile aynı',
    ]);
    expect(await texts({ 'src/first.ts': walker('previous', 'after'), 'src/second.ts': walker('previous', 'next') })).toEqual([]);
  });

  it('reads spacing between tokens alike but keeps the content of a string', async () => {
    const calls = (argument: string): string[] => ['x', 'y', 'z', 'p', 'q', 'r'].map((name) => `  ${name}(${argument});`);
    expect(await texts({ 'src/first.ts': fn('first', calls('i+1')), 'src/second.ts': fn('second', calls('i + 1')) })).toEqual([
      'src/second.ts:2 6 satır src/first.ts:2 ile aynı',
    ]);
    expect(await texts({ 'src/first.ts': fn('first', calls("'a b'")), 'src/second.ts': fn('second', calls("'a  b'")) })).toEqual([]);
  });
});

const FIELDS = ['accountId', 'name', 'currency', 'enabled', 'lastSyncedAt', 'lastError'];
const operation = (name: string, body: string[]): string => [`  query ${name} {`, '    account {', ...body, '    }', '  }'].join('\n');
const template = (name: string, body: string[]): string => [`export const ${name} = gql\``, operation(name, body), '`;'].join('\n');

describe('duplicatesStep GraphQL tokens (R8.2)', () => {
  it('drops GraphQL comments inside templates, so six shared comments are no copy', async () => {
    const comments = FIELDS.map((field) => `      # ${field} is shown in the header`);
    expect(
      await texts({ 'src/first.ts': template('First', [...comments, '      id']), 'src/second.ts': template('Second', [...comments, '      key']) }),
    ).toEqual([]);
  });

  it('matches template fields carrying line-end comments with the same fields in a .graphql document', async () => {
    const commented = FIELDS.map((field) => `      ${field} # from the bank`);
    expect(
      await texts({
        'src/first.ts': template('First', commented),
        'src/second.graphql': operation(
          'Second',
          FIELDS.map((field) => `      ${field}`),
        ),
      }),
    ).toEqual(['src/second.graphql:2 7 satır src/first.ts:3 ile aynı']);
  });

  it('keeps a # inside a string as part of the argument', async () => {
    const painted = (color: string): string[] => FIELDS.map((field) => `      ${field}(color: "${color}")`);
    expect(await texts({ 'src/first.graphql': operation('First', painted('#red')), 'src/second.graphql': operation('Second', painted('#blue')) })).toEqual([]);
  });

  it('does not count variable definitions or argument lines, only selection lines', async () => {
    const variables = FIELDS.map((field) => `    $${field}: String`);
    const argumentLines = FIELDS.map((field) => `      ${field}: $${field}`);
    const mutation = (name: string, result: string): string =>
      [`export const ${name} = gql\``, `  mutation ${name}(`, ...variables, '  ) {', '    save(', ...argumentLines, `    ) { ${result} }`, '  }', '`;'].join(
        '\n',
      );
    expect(await texts({ 'src/first.ts': mutation('First', 'id'), 'src/second.ts': mutation('Second', 'key') })).toEqual([]);
  });
});

const calls = (from: number, to: number): string[] => Array.from({ length: to - from + 1 }, (_, offset) => `call${String(from + offset)}();`);
const asFile = (path: string, lines: string[]): CodeFile => ({ path, lines: lines.map((text, index) => ({ line: index + 1, text, shape: text, locals: [] })) });
const described = (copies: Copy[]): string[] =>
  copies.map(({ at, of, length }) => `${at.file.path}:${String(at.index + 1)} ${String(length)} ${of.file.path}:${String(of.index + 1)}`);

describe('findCopies order and partners (R8.3)', () => {
  it('finds the same copies whatever order the files come in, keeping overlapping copies with different partners', () => {
    const files = [asFile('a.ts', calls(1, 6)), asFile('b.ts', calls(4, 9)), asFile('c.ts', calls(1, 9))];
    const expected = ['c.ts:1 6 a.ts:1', 'c.ts:4 6 b.ts:1'];
    expect(described(findCopies(files, SIX.length))).toEqual(expected);
    expect(
      described(
        findCopies(
          [files[2], files[0], files[1]].filter((file) => file !== undefined),
          SIX.length,
        ),
      ),
    ).toEqual(expected);
  });

  it('leaves out a copy only when reported copies already hold both its sides', () => {
    const files = ['a.ts', 'b.ts', 'c.ts'].map((path) => asFile(path, calls(1, 6)));
    expect(described(findCopies(files, SIX.length))).toEqual(['b.ts:1 6 a.ts:1', 'c.ts:1 6 a.ts:1']);
  });

  it('reports the full length of a copy two files share after a start seventy files share', () => {
    const shared = Array.from({ length: 70 }, (_, index) => asFile(`s${String(index).padStart(2, '0')}.ts`, [...calls(1, 6), `other${String(index)}();`]));
    const pair = ['x.ts', 'y.ts'].map((path) => asFile(path, calls(1, 18)));
    expect(described(findCopies([...shared, ...pair], SIX.length)).filter((copy) => copy.startsWith('y.ts'))).toEqual(['y.ts:1 18 x.ts:1']);
  });
});

describe('duplicatesStep renaming against the line before and by declaration (review 11)', () => {
  const calls = (first: string, rest: string): string[] => [`  go(${first});`, ...[1, 2, 3, 4, 5, 6].map((count) => `  go(${rest}, ${String(count)});`)];
  const twice = (name: string, first: string, rest: string): string =>
    [`export function ${name}(a: number, b: number, c: number) {`, ...calls(first, rest), '}'].join('\n');

  it('starts a copy after a line whose renaming the rest breaks', async () => {
    expect(await texts({ 'src/first.ts': twice('first', 'a', 'a'), 'src/second.ts': twice('second', 'c', 'b') })).toEqual([
      'src/second.ts:3 6 satır src/first.ts:3 ile aynı',
    ]);
  });

  it('maps two block-scoped locals of one name to two names on the other side', async () => {
    const blocks = (name: string, one: string, two: string): string =>
      [
        `export function ${name}(rows: number[]) {`,
        `  { const ${one} = rows[0] ?? 0; rows.push(${one}); rows.push(${one} + 1); }`,
        `  { const ${two} = rows[1] ?? 0; rows.push(${two}); rows.push(${two} + 1); }`,
        ...SIX,
        '}',
      ].join('\n');
    expect(await texts({ 'src/first.ts': blocks('first', 'x', 'x'), 'src/second.ts': blocks('second', 'y', 'z') })).toEqual([
      'src/second.ts:2 8 satır src/first.ts:2 ile aynı',
    ]);
  });
});

describe('duplicatesStep JavaScript tokens (review 11)', () => {
  it('keeps operators of more than one character whole', async () => {
    const lines = (body: string): string[] => ['x', 'y', 'z', 'p', 'q', 'r'].map((name) => `  ${name}(${body});`);
    expect(await texts({ 'src/first.ts': fn('first', lines('a++ + b')), 'src/second.ts': fn('second', lines('a + ++b')) })).toEqual([]);
    expect(await texts({ 'src/first.ts': fn('first', lines('a?.b ?? c')), 'src/second.ts': fn('second', lines('a ? .5 : c')) })).toEqual([]);
  });

  it('keeps the spaces inside a template line as its content', async () => {
    const block = (indent: string): string[] => ['  const text = `', ...['one', 'two', 'three', 'four', 'five', 'six'].map((word) => `${indent}${word}`), '`;'];
    expect(await texts({ 'src/first.ts': fn('first', block('  ')), 'src/second.ts': fn('second', block('    ')) })).toEqual([]);
    expect(await texts({ 'src/first.ts': fn('first', block('  ')), 'src/second.ts': fn('second', block('  ')) })).toEqual([
      'src/second.ts:2 7 satır src/first.ts:2 ile aynı',
    ]);
  });
});

describe('duplicatesStep GraphQL schema definitions (review 11)', () => {
  it('does not count fields of type, input or interface definitions, only selection sets', async () => {
    const definition = (keyword: string, name: string): string => [`${keyword} ${name} {`, ...FIELDS.map((field) => `  ${field}: String`), '}'].join('\n');
    expect(await texts({ 'src/first.graphql': definition('type', 'A'), 'src/second.graphql': definition('type', 'B') })).toEqual([]);
    expect(await texts({ 'src/first.graphql': definition('input', 'A'), 'src/second.graphql': definition('interface', 'B') })).toEqual([]);
    const anonymous = ['{', '  account {', ...FIELDS.map((field) => `    ${field}`), '  }', '}'].join('\n');
    expect(
      await texts({
        'src/first.graphql': [definition('type', 'A'), anonymous].join('\n'),
        'src/second.graphql': operation(
          'B',
          FIELDS.map((field) => `      ${field}`),
        ),
      }),
    ).toEqual(['src/second.graphql:2 7 satır src/first.graphql:10 ile aynı']);
  });
});

describe('duplicatesStep at scale (review 12)', () => {
  it('reports a file repeated many times once per repeat, and a long run of one line once', async () => {
    const body = FIELDS.map((field, index) => `export const ${field} = (value: number) => value * ${String(index + 2)} + call(value);`);
    const files = Object.fromEntries(Array.from({ length: 40 }, (_, index) => [`src/f${String(index).padStart(2, '0')}.ts`, body.join('\n')]));
    const found = await texts(files);
    expect(found).toHaveLength(39);
    expect(found[0]).toBe(`src/f01.ts:1 ${String(FIELDS.length)} satır src/f00.ts:1 ile aynı`);
    const steps = ['export function run(step: (n: number) => void): void {', ...Array.from({ length: 200 }, () => '  step(1);'), '}'];
    expect(await texts({ 'src/steps.ts': steps.join('\n') })).toHaveLength(1);
  });
});
