import { writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { manifestBin, packageBin } from '#src/source/package-bin';
import { runCommand } from '#src/source/run-command';
import { formatStep } from '#src/steps/tools/format-step';
import { lintStep } from '#src/steps/tools/lint-step';
import { typesStep } from '#src/steps/tools/types-step';
import { findingsOf, linkTools, makeApp, makeProject, writeProfile } from './fixture';

const PROJECT = {
  'tsconfig.json': JSON.stringify({ compilerOptions: { strict: true, module: 'Preserve', moduleResolution: 'bundler', types: [] }, include: ['src'] }),
};

describe('lintStep', () => {
  it('passes clean code without any lint script', async () => {
    const dir = await makeProject({ ...PROJECT, 'src/load.ts': 'export async function load(): Promise<number> {\n  return await Promise.resolve(1);\n}\n' });
    expect(await lintStep.run(makeApp(dir, { hasReact: false }), dir)).toEqual([]);
  });

  it('runs type-aware rules, so a floating promise is reported', async () => {
    const dir = await makeProject({ ...PROJECT, 'src/load.ts': 'async function load(): Promise<void> {}\nload();\nexport const done = true;\n' });
    const findings = await lintStep.run(makeApp(dir, { hasReact: false }), dir);
    expect(findings).toEqual([expect.objectContaining({ file: 'src/load.ts', line: 2, text: expect.stringContaining('no-floating-promises') })]);
  });

  it('reports each tsconfig option the type-aware engine rejects, with the reason it gives', async () => {
    const tsconfig = { compilerOptions: { strict: true, baseUrl: '.', paths: { '@/*': ['src/*'] } }, include: ['src'] };
    const dir = await makeProject({ ...PROJECT, 'tsconfig.json': JSON.stringify(tsconfig, null, 2), 'src/a.ts': 'export const total = 1;\n' });
    const findings = await lintStep.run(makeApp(dir, { hasReact: false }), dir);
    expect(findings).toEqual([
      {
        file: 'tsconfig.json',
        line: 4,
        column: 5,
        text: expect.stringContaining("baseUrl TS 7'de kaldırıldı; paths girdilerini ./ ile yaz ve baseUrl'i kaldır (Option 'baseUrl' has been removed"),
      },
      {
        file: 'tsconfig.json',
        line: 7,
        column: 9,
        text: expect.stringContaining("paths girdilerini ./ ile yaz ve baseUrl'i kaldır (Non-relative paths are not allowed"),
      },
    ]);
  });

  it('lints only the shared file list, so sheriff.json ignores and git-ignored files stay out', async () => {
    const bad = 'export const value: any = 1;\n';
    const dir = await makeProject({ ...PROJECT, '.gitignore': 'src/tmp/\n', 'src/legacy/a.ts': bad, 'src/tmp/b.ts': bad, 'src/c.mjs': 'debugger;\n' });
    const findings = await lintStep.run(makeApp(dir, { hasReact: false, ignore: ['**/legacy/**'] }), dir);
    expect(findings).toEqual([expect.objectContaining({ file: 'src/c.mjs', text: expect.stringContaining('no-debugger') })]);
  });

  it("lints with sheriff's profile, so the app's own setting can neither turn a rule off nor ignore a file", async () => {
    const loose = { rules: { 'typescript/no-explicit-any': 'off', 'eslint/no-debugger': 'off' }, ignorePatterns: ['src/**'] };
    const dir = await makeProject({ ...PROJECT, '.oxlintrc.json': JSON.stringify(loose), 'src/a.ts': 'export const value: any = 1;\n' });
    const findings = await lintStep.run(makeApp(dir, { hasReact: false }), dir);
    expect(findings).toEqual([expect.objectContaining({ file: 'src/a.ts', text: expect.stringContaining('no-explicit-any') })]);
  });

  it('allows import cycles among the entity files of an ORM app only; a cycle through any other file is reported there', async () => {
    const dir = await makeProject({
      ...PROJECT,
      'src/order.entity.ts': "import { Line } from './line.entity';\nexport class Order {\n  lines: Line[] = [];\n}\n",
      'src/line.entity.ts': "import { Order } from './order.entity';\nexport class Line {\n  order?: Order;\n}\n",
      'src/user.entity.ts': "import { hash } from './hash';\nexport class User {\n  secret = hash('x');\n}\n",
      'src/hash.ts': "import { User } from './user.entity';\nexport const hash = (value: string): string => `${value}${String(User.name)}`;\n",
    });
    const findings = await lintStep.run(makeApp(dir, { hasReact: false, dependencies: ['typeorm'] }), dir);
    expect(findings).toEqual([expect.objectContaining({ file: 'src/hash.ts', line: 1, text: expect.stringContaining('no-cycle') })]);
  });

  it('lets off filename-case only in the detected router folder', async () => {
    const clean = 'export const total = 1;\n';
    const dir = await makeProject({
      ...PROJECT,
      'tsr.config.json': '{ "routesDirectory": "src/pages/" }',
      'src/pages/$postId.ts': clean,
      'src/routes/$postId.ts': clean,
    });
    const files = async (dependencies: string[]): Promise<string[]> => {
      const outcome = await lintStep.run(makeApp(dir, { hasReact: false, dependencies, ignore: [] }), dir);
      return Array.isArray(outcome) ? outcome.map((finding) => finding.file).sort() : [];
    };
    expect(await files(['@tanstack/react-router'])).toEqual(['src/routes/$postId.ts']);
    expect(await files([])).toEqual(['src/pages/$postId.ts', 'src/routes/$postId.ts']);
  });
});

describe('lintStep file list', () => {
  it('lints a file the app ignores in .eslintignore or .oxlintignore, while a clean file beside it still counts', async () => {
    for (const ignoreFile of ['.eslintignore', '.oxlintignore']) {
      const dir = await makeProject({
        ...PROJECT,
        [ignoreFile]: 'src/app.ts\n',
        'src/clean.ts': 'export const valid = true;\n',
        'src/app.ts': 'export const bad: any = 1;\n',
      });
      const findings = await lintStep.run(makeApp(dir, { hasReact: false }), dir);
      expect(findings).toEqual([expect.objectContaining({ file: 'src/app.ts', text: expect.stringContaining('no-explicit-any') })]);
    }
  });

  it('lints the frontmatter and scripts of every .astro file, in or out of the source folders, and leaves a clean one green', async () => {
    const page = '---\nconst probe: any = 1;\n---\n<div>{probe}</div>\n<script>\n  debugger;\n</script>\n';
    const dir = await makeProject({
      ...PROJECT,
      'src/page.astro': page,
      'src/clean.astro': '---\nconst title = "x";\n---\n<h1>{title}</h1>\n',
      'docs/out.astro': page,
    });
    const findings = await lintStep.run(makeApp(dir, { hasReact: false }), dir);
    expect(Array.isArray(findings) ? findings.map((finding) => `${finding.file}:${String(finding.line)}`).sort() : findings).toEqual([
      'docs/out.astro:2',
      'docs/out.astro:6',
      'src/page.astro:2',
      'src/page.astro:6',
    ]);
  });
});

describe('referee file lists with a name that reads as a flag (S2)', () => {
  it('lints and format-checks a file whose name starts with a dash', async () => {
    const dir = await makeProject({ ...PROJECT, '-draft.ts': 'export const bad: any =  1;\n', 'src/clean.ts': 'export const valid = true;\n' });
    const app = makeApp(dir, { hasReact: false });
    expect(await lintStep.run(app, dir)).toEqual([expect.objectContaining({ file: '-draft.ts', text: expect.stringContaining('no-explicit-any') })]);
    expect(await formatStep.run(app, dir)).toContainEqual({ file: '-draft.ts', text: 'prettier biçiminde değil' });
  });
});

describe('lintStep exceptions', () => {
  it('lets off a rule for exactly the files a sheriff.json exception names, and fails a named file where the rule does not fire', async () => {
    const dir = await makeProject({ ...PROJECT, 'src/a.mjs': 'debugger;\n', 'src/b.mjs': 'debugger;\n', 'src/c.mjs': 'export const c = 1;\n' });
    const lintExceptions = [{ rule: 'eslint/no-debugger', files: ['src/a.mjs', 'src/c.mjs'], reason: 'hata ayıklama betiği' }];
    const findings = await lintStep.run(makeApp(dir, { hasReact: false, lintExceptions }), dir);
    expect(Array.isArray(findings) ? findings.map((finding) => `${finding.file}: ${finding.text.split(' [')[0] ?? ''}`) : findings).toEqual([
      'src/b.mjs: `debugger` statement is not allowed',
      'sheriff.json: gereksiz istisna: eslint/no-debugger src/c.mjs dosyasında çıkmıyor; listeden çıkar',
    ]);
  });
});

describe('lintStep scope', () => {
  const BAD = 'console.log(1);\nexport const bad: any = 1;\n';
  const FILES = {
    ...PROJECT,
    'tsconfig.json': JSON.stringify({ compilerOptions: { strict: true, module: 'Preserve', moduleResolution: 'bundler', types: [] }, include: ['**/*.ts'] }),
    'vite.config.ts': BAD,
    'scripts/out.ts': BAD,
    'tests/unit.ts': BAD,
    'e2e/login.ts': BAD,
    'src/page.astro': `---\n${BAD}---\n<p>x</p>\n`,
    'src/view.vue': '<script setup lang="ts">\nconsole.log(1);\n</script>\n',
    'src/gql/graphql.ts': BAD,
    'src/legacy/old.ts': BAD,
    'web/package.json': '{}',
    'web/src/a.ts': BAD,
  };

  async function localFindings(dir: string, script: string): Promise<string[]> {
    const [, ...args] = script.split(' ');
    const env = { OXLINT_TSGOLINT_PATH: manifestBin('oxlint-tsgolint', 'tsgolint') };
    const { stdout } = await runCommand([packageBin('oxlint', 'bin/oxlint'), ...args, '--format', 'json'], dir, { env });
    const diagnostics: { filename: string; code: string; labels: { span: { line: number } }[] }[] = JSON.parse(stdout).diagnostics;
    return diagnostics.map((item) => `${item.filename}:${String(item.labels[0]?.span.line)}:${item.code}`).sort();
  }

  it("lints every JS, TS and .astro file of the app, outside src and test too, and finds what the app's own lint script finds", async () => {
    const dir = await makeProject(FILES);
    const app = makeApp(dir, { hasReact: false, ignore: ['**/gql/**', '**/legacy/**'], nestedApps: ['web'] });
    await writeProfile(app);
    const findings = await lintStep.run(app, dir);
    const referee = (Array.isArray(findings) ? findings : [])
      .map((finding) => `${finding.file}:${String(finding.line)}:${/\[(.+)\]$/.exec(finding.text)?.[1] ?? ''}`)
      .sort();
    const files = [...new Set(referee.map((entry) => entry.split(':')[0]))];
    expect(files).toEqual(['e2e/login.ts', 'scripts/out.ts', 'src/page.astro', 'tests/unit.ts', 'vite.config.ts']);
    const { appProfile } = await import('#src/profile/app-profile');
    const script = (await appProfile(app)).scripts['lint'] ?? '';
    expect(script).toBe('oxlint --type-aware --deny-warnings .');
    expect(await localFindings(dir, script)).toEqual(referee);
  });

  it('keeps a nested app, generated code and sheriff.json ignores out, and lets the clean file pass', async () => {
    const dir = await makeProject({ ...PROJECT, 'src/a.ts': 'export const a = 1;\n', 'web/package.json': '{}', 'web/src/b.ts': 'export const b: any = 1;\n' });
    expect(await lintStep.run(makeApp(dir, { hasReact: false, nestedApps: ['web'] }), dir)).toEqual([]);
  });

  it('leaves a file outside every tsconfig project to the types step, then lints it with types once a project takes it in', async () => {
    const options = { strict: true, module: 'Preserve', moduleResolution: 'bundler', types: [], noEmit: true, paths: { '@/*': ['./src/*'] } };
    const tsconfig = (include: string[]): string => JSON.stringify({ compilerOptions: options, include });
    const call = "import { job } from '@/job';\nexport function run(): void {\n  job();\n}\n";
    const dir = await makeProject({
      'tsconfig.json': tsconfig(['src']),
      'src/job.ts': 'export async function job(): Promise<void> {}\n',
      'scripts/alias.ts': call,
    });
    await linkTools(dir);
    const app = makeApp(dir, { hasReact: false, aliases: [{ prefix: '@/', target: 'src' }] });
    const texts = async (): Promise<string[]> => {
      const all = [...findingsOf(await typesStep.run(app, dir)), ...findingsOf(await lintStep.run(app, dir))];
      return all.map((finding) => `${finding.file}: ${finding.text.split(';')[0] ?? ''}`);
    };
    expect(await texts()).toEqual(['scripts/alias.ts: hiçbir tsconfig projesi bu dosyayı kapsamıyor']);
    await writeFile(join(dir, 'tsconfig.json'), tsconfig(['src', 'scripts']));
    expect((await texts()).join()).toContain('scripts/alias.ts: Promises must be awaited');
    await writeFile(join(dir, 'scripts/alias.ts'), call.replace('  job();', '  void job();'));
    expect(await texts()).toEqual([]);
  });
});
