import { rm } from 'node:fs/promises';
import { describe, expect, it } from 'vitest';
import { unusedStep } from '#src/steps/unused-step';
import { findingsOf, makeApp, makeProject } from './fixture';

describe('unusedStep', () => {
  it('reports an orphan file and passes once it is gone', async () => {
    const dir = await makeProject({
      'package.json': JSON.stringify({ name: 'x', type: 'module', main: 'src/index.ts' }),
      'src/index.ts': "import { used } from './used';\nconsole.log(used);",
      'src/used.ts': 'export const used = 1;',
      'src/orphan.ts': 'export const orphan = 1;',
      'src/gql/graphql.ts': 'export const generated = 1;',
    });
    expect(findingsOf(await unusedStep.run(makeApp(dir), dir))).toEqual([{ file: 'src/orphan.ts', text: 'hiçbir yerden kullanılmayan dosya' }]);
    expect(findingsOf(await unusedStep.run(makeApp(dir, { ignore: ['**/orphan.ts'] }), dir))).toEqual([]);
    await rm(`${dir}/src/orphan.ts`);
    expect(findingsOf(await unusedStep.run(makeApp(dir), dir))).toEqual([]);
  });

  it('leaves an ignored test file out of the run, so what only it imports is unused', async () => {
    const dir = await makeProject({
      'package.json': JSON.stringify({ name: 'x', type: 'module', main: 'src/index.ts', devDependencies: { vitest: '*' } }),
      'src/index.ts': "import { used } from './a';\nconsole.log(used);",
      'src/a.ts': 'export const used = 1;\nexport const onlyLegacy = 2;',
      'src/legacy/old.test.ts': "import { it } from 'vitest';\nimport { onlyLegacy } from '../a';\nit('x', () => onlyLegacy);",
    });
    const app = makeApp(dir, { ignore: ['src/legacy/**'] });
    expect(findingsOf(await unusedStep.run(app, dir))).toEqual([
      { file: 'package.json', line: 1, column: 71, text: 'kullanılmayan geliştirme paketi: vitest' },
      { file: 'src/a.ts', line: 2, column: 14, text: 'kullanılmayan export: onlyLegacy' },
    ]);
  });
});

describe('unusedStep knip setup and report (2.16)', () => {
  it('merges the app’s own knip setting with sheriff’s ignores and reports entry exports nobody uses', async () => {
    const dir = await makeProject({
      'package.json': JSON.stringify({ name: 'x', type: 'module', main: 'src/index.ts', devDependencies: { sheriff: '*' } }),
      'knip.json': JSON.stringify({ entry: ['src/index.ts', 'src/tool.ts'] }),
      'src/index.ts': "import { used } from './a';\nconsole.log(used);\nexport const unusedEntry = 1;",
      'src/a.ts': 'export const used = 1;',
      'src/tool.ts': 'console.log(1);',
      'src/gql/graphql.ts': 'export const generated = 1;',
    });
    expect(findingsOf(await unusedStep.run(makeApp(dir), dir))).toEqual([
      { file: 'src/index.ts', line: 3, column: 14, text: 'kullanılmayan export: unusedEntry' },
    ]);
  });

  it('names both sides of a duplicate export and says when knip itself fails', async () => {
    const dir = await makeProject({
      'package.json': JSON.stringify({ name: 'x', type: 'module', main: 'src/index.ts' }),
      'src/index.ts': "import first, { named } from './a';\nconsole.log(first, named);",
      'src/a.ts': 'export const named = 1;\nexport default named;',
    });
    expect(findingsOf(await unusedStep.run(makeApp(dir), dir))).toEqual([
      { file: 'src/a.ts', line: 1, column: 14, text: 'iki adla export edilmiş: named, default' },
    ]);
    const broken = await makeProject({ 'package.json': '{}', 'knip.ts': 'throw new Error("bad");' });
    const outcome = await unusedStep.run(makeApp(broken), broken);
    expect(findingsOf(outcome).map((finding) => finding.text)).toEqual([
      'knip ayarı okunamadı: error: bad',
      expect.stringMatching(/^araç hatası: knip çalışmadı: /),
    ]);
  });

  it('leaves the exports of a package’s published entry files alone', async () => {
    const dir = await makeProject({
      'package.json': JSON.stringify({ name: 'lib', type: 'module', exports: { './tools': './src/tools.ts' } }),
      'src/tools.ts': 'export const tool = 1;',
    });
    expect(findingsOf(await unusedStep.run(makeApp(dir), dir))).toEqual([]);
  });
});

describe('unusedStep CommonJS members read through a default import', () => {
  const files = {
    'package.json': JSON.stringify({ name: 'x', main: 'src/index.ts', devDependencies: { tailwindcss: '*' } }),
    'tailwind.config.js': "const { light, fixed } = require('./src/palette');\nmodule.exports = { theme: { colors: { ...light, ...fixed } } };\n",
    'src/palette.js':
      'const light = { bg: 1 };\nconst dark = { bg: 2 };\nconst fixed = { red: 3 };\nconst unused = { blue: 4 };\nconst soft = { gray: 5 };\nmodule.exports = { light, dark, fixed, unused, soft };\n',
    'src/index.ts': [
      "import palette from './palette';",
      'export const night = palette.dark;',
      "export const muted = palette['soft'];",
      "export const pick = (scheme: 'light' | 'dark') => palette[scheme];",
      'export const shadowed = (palette: { unused: number }) => palette.unused;',
      'export const write = () => {',
      '  palette.unused = { blue: 5 };',
      '};',
    ].join('\n'),
  };

  it('drops a member the default import reads by dot or literal key, and keeps one only written, shadowed or never read', async () => {
    const dir = await makeProject(files);
    const outcome = await unusedStep.run(makeApp(dir, { hasReact: false }), dir);
    expect(
      findingsOf(outcome)
        .filter((finding) => finding.file === 'src/palette.js')
        .map((finding) => finding.text),
    ).toEqual(['kullanılmayan export: unused']);
  });

  it('keeps the finding when nothing reads the member, and when only another module of the same name is imported', async () => {
    const dir = await makeProject({
      ...files,
      'src/index.ts': "import palette from './other';\nexport const night = palette.dark;\n",
      'src/other.js': 'module.exports = { dark: 1 };\n',
    });
    const outcome = await unusedStep.run(makeApp(dir, { hasReact: false }), dir);
    const texts = findingsOf(outcome)
      .filter((finding) => finding.file === 'src/palette.js')
      .map((finding) => finding.text);
    expect(texts).toContain('kullanılmayan export: dark');
  });
});

describe('unusedStep CommonJS member reads by context and scope (S2)', () => {
  const base = {
    'package.json': JSON.stringify({ name: 'x', main: 'src/index.ts', devDependencies: { tailwindcss: '*' } }),
    'tailwind.config.js': "const { light } = require('./src/palette');\nmodule.exports = { theme: { colors: { ...light } } };\n",
    'src/palette.js': 'const light = { bg: 1 };\nlet dark = 2;\nmodule.exports = { light, dark };\n',
  };
  const darkFindings = async (lines: string[], extra: Record<string, string> = {}): Promise<number> => {
    const dir = await makeProject({ ...base, 'src/index.ts': ["import palette from './palette';", ...lines].join('\n'), ...extra });
    const outcome = await unusedStep.run(makeApp(dir, { hasReact: false }), dir);
    return findingsOf(outcome).filter((finding) => finding.file === 'src/palette.js' && finding.text === 'kullanılmayan export: dark').length;
  };

  it.each([
    ['delete', ['export const drop = () => delete palette.dark;']],
    ['an array pattern target', ['export const fill = () => {', '  [palette.dark] = [1];', '};']],
    ['an object pattern target', ['export const fill = (value: { a: number }) => {', '  ({ a: palette.dark } = value);', '};']],
    ['a for…in head', ['export const walk = (value: object) => {', '  for (palette.dark in value) break;', '};']],
    ['a named function expression of the same name', ['export const read = function palette() {', '  return palette.dark;', '};']],
    ['a class expression of the same name', ['export const Read = class palette {', '  static dark() {', '    return palette.dark;', '  }', '};']],
    [
      'a var hoisted from a block',
      ['export function read(isSet: boolean) {', '  if (isSet) {', '    var palette = { dark: 0 };', '  }', '  return palette.dark;', '}'],
    ],
  ])('keeps dark unused when the only use is %s', async (_form, lines) => {
    expect(await darkFindings(lines)).toBe(1);
  });

  it.each([
    ['a compound assignment', ['export const bump = () => {', '  palette.dark += 1;', '};']],
    ['an update', ['export const bump = () => {', '  palette.dark++;', '};']],
    [
      'a pattern default value',
      ['export const fill = (values: number[]) => {', '  let first = 0;', '  [first = palette.dark] = values;', '  return first;', '};'],
    ],
    [
      'a parameter default beside a var of the same name in the body',
      ['export function read(value = palette.dark) {', '  var palette = 1;', '  return [value, palette];', '}'],
    ],
  ])('counts %s as reading dark', async (_form, lines) => {
    expect(await darkFindings(lines)).toBe(0);
  });

  it('does not count a read in a file knip itself reports as unused', async () => {
    expect(
      await darkFindings(['export const light = palette.light;'], {
        'src/orphan.ts': "import palette from './palette';\nexport const night = palette.dark;\n",
      }),
    ).toBe(1);
  });
});

describe('unusedStep Expo app without update settings (S2)', () => {
  it('does not ask for expo-updates when app.json leaves updates unset', async () => {
    const dir = await makeProject({
      'package.json': JSON.stringify({ name: 'mobile', main: 'expo-router/entry', dependencies: { expo: '~54.0.0', 'expo-router': '~6.0.0' } }),
      'app.json': JSON.stringify({ expo: { name: 'mobile', slug: 'mobile', plugins: ['expo-router'] } }),
      'src/app/index.tsx': 'export default function Home() {\n  return null;\n}\n',
    });
    const outcome = await unusedStep.run(makeApp(dir, { hasReact: true, dependencies: ['expo', 'expo-router'] }), dir);
    expect(findingsOf(outcome).filter((finding) => finding.text.includes('expo-updates'))).toEqual([]);
  });
});
