import { describe, expect, it } from 'vitest';
import { jsonProblem } from '#src/source/json-check';
import { jsonFileFindings } from '#src/steps/structure/json-files';
import { makeProject } from './fixture';

describe('jsonProblem (2.18)', () => {
  it('passes strict JSON: nesting, escapes, numbers, words and a byte order mark', () => {
    for (const text of ['{"a": [1, -2.5e3, true, false, null], "b": {"c": "x\\n\\u00e7\\"q"}}', '﻿[]', '  "s"  ', '0']) expect(jsonProblem(text)).toBeNull();
  });

  it('names what breaks strict JSON and where', () => {
    const cases: [string, number, string][] = [
      ['{"a": 1,}', 7, 'sondaki virgül'],
      ['{\n  // why\n  "a": 1\n}', 4, "yorum JSON'da olmaz"],
      ["{'a': 1}", 1, "beklenmeyen '''"],
      ['{"a": 1', 7, 'beklenmeden bitiyor'],
      ['{"a": "x', 6, 'kapanmamış string'],
      ['{"a": 01}', 7, "beklenmeyen '1'"],
      ['{"a": "\\q"}', 7, 'geçersiz kaçış'],
      ['{} {}', 3, 'değerden sonra fazla içerik'],
      ['  ', 0, 'boş dosya'],
    ];
    for (const [text, offset, reason] of cases) expect(jsonProblem(text)).toEqual({ offset, reason });
  });
});

describe('jsonFileFindings (2.18)', () => {
  it('fails a broken JSON file at its line, and reads JSONC files with comments and trailing commas', async () => {
    const dir = await makeProject({
      'package.json': '{\n  "name": "a",\n}',
      'tsconfig.json': '{\n  // strict\n  "compilerOptions": {},\n}',
      'tsconfig.app.json': '{\n  "compilerOptions": {\n}',
      '.vscode/settings.json': '{ /* editor */ }',
      'src/locales/tr.json': '{ "a": "b" }',
      'notes.jsonc': '{ "a": -1, }',
    });
    const files = ['package.json', 'tsconfig.json', 'tsconfig.app.json', '.vscode/settings.json', 'src/locales/tr.json', 'notes.jsonc', 'src/a.ts'];
    const found = (await jsonFileFindings(dir, files)).map((finding) => `${finding.file}:${String(finding.line)} ${finding.text.split(':')[0] ?? ''}`);
    expect(found).toEqual(['package.json:2 bozuk JSON', 'tsconfig.app.json:3 bozuk JSONC']);
  });
});
