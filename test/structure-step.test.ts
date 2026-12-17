import { describe, expect, it } from 'vitest';
import { structureStep } from '#src/steps/structure/structure-step';
import { findingsOf, makeApp, makeProject } from './fixture';

describe('structureStep', () => {
  it('collects path, component, hook, import and comment findings and skips generated code', async () => {
    const dir = await makeProject({
      'src/UserCard.tsx': "import { api } from '../api';\nexport function Card() { return <div />; }\n",
      'src/gql/graphql.ts': '/*\n generated\n*/\nexport const a = 1;\n',
    });
    expect(findingsOf(await structureStep.run(makeApp(dir), dir)).map((finding) => finding.text)).toEqual([
      'dosya adı küçük harf ve tireli olmalı',
      'Card bileşeni card.tsx dosyasında durmalı',
      'üst klasöre çıkan import yerine kök takma adı (tsconfig paths ya da package.json imports, ör. @/*) tanımlanıp kullanılmalı: ../api',
    ]);
  });

  it('reads JavaScript and ESM/CommonJS TypeScript modules as well', async () => {
    const dir = await makeProject({
      'src/a-script.js': 'export const total = (x) => x;\n',
      'src/b-view.jsx': 'export const view = (v) => v;\n',
      'src/c-module.mts': 'export const module = (m: number) => m;\n',
      'src/d-common.cts': 'export const common = (n: number) => n;\n',
    });
    const files = findingsOf(await structureStep.run(makeApp(dir, { hasReact: false }), dir)).map((finding) => finding.file);
    expect(files).toEqual(['src/a-script.js', 'src/b-view.jsx', 'src/c-module.mts', 'src/d-common.cts']);
  });

  it('leaves component rules out of apps without React', async () => {
    const dir = await makeProject({ 'src/server.tsx': 'export function Server() { return <div />; }\nexport function Other() { return <div />; }\n' });
    expect(findingsOf(await structureStep.run(makeApp(dir, { hasReact: false }), dir))).toEqual([]);
  });

  it('fails an app whose every source file is ignored and counts the files sheriff.json ignores', async () => {
    const dir = await makeProject({
      'src/legacy/old.ts': 'export const old = 1;\n',
      'src/kept.ts': 'export const kept = 1;\n',
      'src/gql/made.ts': 'export const made = 1;\n',
    });
    const legacy = await structureStep.run(makeApp(dir, { ignore: ['**/gql/**', '**/legacy/**'] }), dir);
    expect(legacy).toEqual({ findings: [], notes: [{ file: 'sheriff.json', text: 'ignore ile dışlanan dosya: 1' }] });
    const everything = await structureStep.run(makeApp(dir, { ignore: ['**/gql/**', 'src/**'] }), dir);
    expect(findingsOf(everything)).toEqual([{ file: '', text: 'denetlenen kaynak dosya yok (src)' }]);
    expect(findingsOf(await structureStep.run(makeApp(dir, { sourceDirs: [] }), dir))[0]?.text).toBe('denetlenen kaynak dosya yok (kaynak klasörü yok)');
  });
});

describe('structureStep Astro', () => {
  const run = async (files: Record<string, string>): Promise<string[]> => {
    const dir = await makeProject(files);
    const findings = findingsOf(await structureStep.run(makeApp(dir, { hasReact: false, dependencies: ['astro'] }), dir));
    return findings.map((finding) => `${finding.file}:${String(finding.line)}:${String(finding.column)} ${finding.text}`);
  };

  it('checks imports and comments in the frontmatter and in script blocks, at their place in the .astro file', async () => {
    const page = [
      '---',
      '// Başlık bileşeni burada duruyor',
      "import Card from '../../components/card.astro';",
      '---',
      '<Card />',
      '<script>',
      '  // eslint-disable-next-line no-console',
      "  import { start } from '../../lib/start';",
      '  start();',
      '</script>',
      '<script type="application/ld+json">{"name": "x"}</script>',
    ].join('\n');
    const climb = 'üst klasöre çıkan import yerine kök takma adı (tsconfig paths ya da package.json imports, ör. @/*) tanımlanıp kullanılmalı';
    expect(await run({ 'src/pages/blog/index.astro': `${page}\n` })).toEqual([
      `src/pages/blog/index.astro:3:1 ${climb}: ../../components/card.astro`,
      `src/pages/blog/index.astro:8:3 ${climb}: ../../lib/start`,
      'src/pages/blog/index.astro:2:1 yorum İngilizce olmalı',
      'src/pages/blog/index.astro:7:3 bastırma yorumu yasak; kodu kurala uydur',
    ]);
  });

  it('checks template comments with the same rules and passes a clean page', async () => {
    const page = '---\nconst title = "x";\n---\n<!-- prettier-ignore -->\n<h1>{title}</h1>\n<!--\n  Bu başlık sayfanın en üstünde\n-->\n';
    expect(await run({ 'src/pages/index.astro': page })).toEqual([
      'src/pages/index.astro:4:1 bastırma yorumu yasak; kodu kurala uydur',
      'src/pages/index.astro:6:1 çok satırlı yorum yerine kısa tek satır yazılmalı',
      'src/pages/index.astro:6:1 yorum İngilizce olmalı',
    ]);
    const clean = "---\n// Page title, shared with the layout\nimport { title } from './title';\n---\n<!-- hero -->\n<h1>{title}</h1>\n";
    expect(await run({ 'src/pages/index.astro': clean, 'src/pages/title.ts': "export const title = 'x';\n" })).toEqual([]);
  });

  it('reads a file without frontmatter as template: visible text is no code, and a script comment counts once', async () => {
    const page =
      "<p>Adres: https://example.com/ burada</p>\n<p>import x from '../secret'</p>\n<script>\n  // Türkçe açıklama burada duruyor\n  const a = 1;\n</script>\n";
    expect(await run({ 'src/pages/plain.astro': page })).toEqual(['src/pages/plain.astro:4:3 yorum İngilizce olmalı']);
    expect(await run({ 'src/pages/plain.astro': '<p>Adres: https://example.com/ x</p>\n' })).toEqual([]);
  });

  it('finds the frontmatter after a blank line or a byte order mark', async () => {
    const climb = 'üst klasöre çıkan import yerine kök takma adı (tsconfig paths ya da package.json imports, ör. @/*) tanımlanıp kullanılmalı';
    for (const lead of ['\n', '\uFEFF']) {
      const findings = await run({ 'src/pages/a.astro': `${lead}---\nimport x from '../secret';\n---\n<p>{x}</p>\n` });
      expect(findings.map((finding) => finding.replace(/^\S+ /, ''))).toEqual([`${climb}: ../secret`]);
    }
  });

  it('checks comments inside template expressions and attribute values', async () => {
    const page = '---\nconst a = 1;\n---\n{/* Türkçe açıklama burada duruyor */}\n<div title={a /* başlık değeri burada */}>{a}</div>\n{/* Hero section */}\n';
    expect(await run({ 'src/pages/index.astro': page })).toEqual([
      'src/pages/index.astro:4:2 yorum İngilizce olmalı',
      'src/pages/index.astro:5:15 yorum İngilizce olmalı',
    ]);
  });

  it('checks an .astro file outside the source folders too', async () => {
    const findings = await run({
      'src/total.ts': 'export const total = 1;\n',
      'docs/other.astro': "---\n// Türkçe açıklama burada duruyor\nimport x from '../src/total';\n---\n<p>{x}</p>\n",
    });
    expect(findings.map((finding) => finding.split(' ')[0])).toEqual(['docs/other.astro:3:1', 'docs/other.astro:2:1']);
  });

  it('reads a JSON script as data: what would be a climbing import or a Turkish comment in code is no finding there', async () => {
    const data = '<script type="application/ld+json">\nimport x from \'../../secret\';\n// Türkçe açıklama burada duruyor\n</script>\n';
    expect(await run({ 'src/pages/blog/data.astro': data })).toEqual([]);
    const code = data.replace(' type="application/ld+json"', '');
    expect((await run({ 'src/pages/blog/data.astro': code })).length).toBe(2);
  });

  it('reports what the Astro compiler cannot read, where it points', async () => {
    expect(await run({ 'src/pages/index.astro': '---\nconst a = ;\n---\n<h1>{a}</h1>\n' })).toEqual([
      'src/pages/index.astro:2:11 Astro okuyamıyor: Unexpected token',
    ]);
  });
});

describe('structureStep comments outside the source folders', () => {
  it('checks comments in config files and scripts of every JS and TS kind, and nothing else there', async () => {
    const dir = await makeProject({
      'src/total.ts': 'export const total = 1;\n',
      'tailwind.config.js': '// Tema renkleri burada tanımlanır\nmodule.exports = {};\n',
      'codegen.ts': "// Şema dosyası backend'den okunur\nexport default { schema: '../backend' };\n",
      'scripts/BadName.mjs': '// Reads the schema\nexport const x = (a1, a2, a3, a4, a5) => a1;\n',
    });
    const findings = findingsOf(await structureStep.run(makeApp(dir, { hasReact: false }), dir));
    expect(findings.map((finding) => `${finding.file}:${String(finding.line)} ${finding.text}`)).toEqual([
      'codegen.ts:1 yorum İngilizce olmalı',
      'tailwind.config.js:1 yorum İngilizce olmalı',
    ]);
  });
});

describe('structureStep comments in declaration files and suppression in every formatted file', () => {
  const lines = async (files: Record<string, string>, sourceDirs = ['src']): Promise<string[]> => {
    const dir = await makeProject(files);
    const findings = findingsOf(await structureStep.run(makeApp(dir, { hasReact: false, sourceDirs }), dir));
    return findings.map((finding) => `${finding.file}:${String(finding.line)} ${finding.text}`);
  };

  it('reads comments in a hand-written .d.ts, never in a generated one', async () => {
    expect(
      await lines({
        'src/total.ts': 'export const total = 1;\n',
        'src/global.d.ts': '// Pencereye eklenen alanların tanımı için\ndeclare const build: string;\n',
        'src/vite-env.d.ts': '/// <reference types="vite/client" />\n',
        'next-env.d.ts': '// Bu dosya Next tarafından üretilir, düzenlenmez\n',
        'src/gql/graphql.d.ts': '// Bu dosya üretilir, düzenlenmez burada\n',
      }),
    ).toEqual(['src/global.d.ts:1 yorum İngilizce olmalı']);
  });

  it('fails a prettier-ignore in CSS, Markdown, YAML and HTML, and leaves the word in prose alone', async () => {
    expect(
      await lines({
        'src/total.ts': 'export const total = 1;\n',
        'src/a.css': '/* prettier-ignore */\na{color:red}\n',
        'docs/b.md': '<!-- prettier-ignore-start -->\n| a |\n<!-- prettier-ignore-end -->\n',
        'c.yaml': '# prettier-ignore\nkey  : value\n',
        'd.html': '<!-- prettier-ignore -->\n<p>x</p>\n',
        'README.md': 'Sheriff forbids `prettier-ignore` comments.\n',
      }),
    ).toEqual([
      'c.yaml:1 bastırma yorumu yasak; kodu kurala uydur',
      'd.html:1 bastırma yorumu yasak; kodu kurala uydur',
      'docs/b.md:1 bastırma yorumu yasak; kodu kurala uydur',
      'docs/b.md:3 bastırma yorumu yasak; kodu kurala uydur',
      'src/a.css:1 bastırma yorumu yasak; kodu kurala uydur',
    ]);
  });

  it('still reads comments outside the source folders when the app has no source folder', async () => {
    expect(await lines({ 'codegen.ts': "// Şema dosyası backend'den okunur\nexport default {};\n", 'package.json': '{}' }, [])).toEqual([
      ':undefined denetlenen kaynak dosya yok (kaynak klasörü yok)',
      'codegen.ts:1 yorum İngilizce olmalı',
    ]);
  });
});

describe('structureStep comment edge cases', () => {
  const lines = async (files: Record<string, string>): Promise<string[]> => {
    const dir = await makeProject({ 'src/total.ts': 'export const total = 1;\n', ...files });
    const findings = findingsOf(await structureStep.run(makeApp(dir, { hasReact: false }), dir));
    return findings.map((finding) => `${finding.file}:${String(finding.line)} ${finding.text}`);
  };

  it('reads triple-slash directives as directives, not as a comment paragraph', async () => {
    const directives = '/// <reference types="vite/client" />\n/// <reference path="./env.d.ts" />\n/// <amd-module name="x" />\n';
    expect(await lines({ 'src/env.d.ts': `${directives}declare const build: string;\n`, 'src/main.ts': `${directives}export const answer = 1;\n` })).toEqual(
      [],
    );
    expect(
      await lines({ 'src/main.ts': '/// <reference types="vite/client" />\n// First note line\n// second note line\nexport const answer = 1;\n' }),
    ).toEqual(['src/main.ts:2 çok satırlı yorum yerine kısa tek satır yazılmalı']);
  });

  it('reports a comment in a .d.mts or .d.cts file once', async () => {
    expect(
      await lines({
        'src/types.d.mts': '// Pencereye eklenen alanların tanımı için\nexport {};\n',
        'src/types.d.cts': '// Pencereye eklenen alanların tanımı için\nexport {};\n',
      }),
    ).toEqual(['src/types.d.cts:1 yorum İngilizce olmalı', 'src/types.d.mts:1 yorum İngilizce olmalı']);
  });

  it('fails prettier-ignore in GraphQL, JSONC, JSON5 and an Astro style block, never in Markdown code or a CSS string', async () => {
    expect(
      await lines({
        'src/a.graphql': '# prettier-ignore\ntype  A { a: Int }\n',
        'src/c.jsonc': '{\n  /* prettier-ignore */\n  "a":   [1,2]\n}\n',
        'src/d.json5': '{\n  // prettier-ignore\n  a:   [1,2]\n}\n',
        'src/pages/e.astro': '<h1>x</h1>\n<style>\n  /* prettier-ignore */\n  h1   {color:red}\n</style>\n',
        'docs/f.md': 'Use `<!-- prettier-ignore -->` sparingly.\n\n```html\n<!-- prettier-ignore -->\n<p>x</p>\n```\n',
        'src/g.css': 'a::after { content: "/* prettier-ignore */"; }\n',
      }),
    ).toEqual([
      'src/a.graphql:1 bastırma yorumu yasak; kodu kurala uydur',
      'src/c.jsonc:2 bastırma yorumu yasak; kodu kurala uydur',
      'src/d.json5:2 bastırma yorumu yasak; kodu kurala uydur',
      'src/pages/e.astro:3 bastırma yorumu yasak; kodu kurala uydur',
    ]);
  });
});

describe('structureStep suppression where Prettier honours it', () => {
  const lines = async (files: Record<string, string>): Promise<string[]> => {
    const dir = await makeProject({ 'src/total.ts': 'export const total = 1;\n', ...files });
    const findings = findingsOf(await structureStep.run(makeApp(dir, { hasReact: false }), dir));
    return findings.map((finding) => `${finding.file}:${String(finding.line)} ${finding.text}`);
  };
  const BANNED = 'bastırma yorumu yasak; kodu kurala uydur';

  it('fails a suppression in an HTML style or script block and after code on a CSS line', async () => {
    expect(
      await lines({
        'src/page.html': '<style>\n  /* prettier-ignore */\n  b   {color:blue}\n</style>\n<script>\n  // prettier-ignore\n  const  a=1;\n</script>\n',
        'src/a.css': 'a { color: red; } /* prettier-ignore */\nb   {color:blue}\n',
        'src/b.css': 'a::after { content: "/* prettier-ignore */"; }\n',
      }),
    ).toEqual([`src/a.css:1 ${BANNED}`, `src/page.html:2 ${BANNED}`, `src/page.html:6 ${BANNED}`]);
  });

  it('reports a suppression in an Astro script once, where the code reading finds it', async () => {
    expect(
      await lines({
        'src/pages/scr.astro':
          '<p>a</p>\n<script>\n  // prettier-ignore\n  const  a=1;\n</script>\n<style>\n  /* prettier-ignore */\n  b   {color:blue}\n</style>\n',
      }),
    ).toEqual([`src/pages/scr.astro:3 ${BANNED}`, `src/pages/scr.astro:7 ${BANNED}`]);
  });

  it('closes a Markdown fence only with the same character, at least as long', async () => {
    expect(
      await lines({
        'docs/a.md': '~~~md\n```\n~~~\n\n<!-- prettier-ignore -->\n| a |  b |\n',
        'docs/b.md': '````md\n```html\n<!-- prettier-ignore -->\n```\n````\n',
        'docs/c.md': '````md\n```\n<!-- prettier-ignore -->\n````\n',
        'docs/d.md': '```md\n``` not a close\n<!-- prettier-ignore -->\n```\n',
        'docs/e.md': 'text\n\n    ```\n<!-- prettier-ignore -->\n| a |  b |\n',
      }),
    ).toEqual([`docs/a.md:5 ${BANNED}`, `docs/e.md:4 ${BANNED}`]);
  });
});
