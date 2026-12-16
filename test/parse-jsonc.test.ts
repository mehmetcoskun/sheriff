import { describe, expect, it } from 'vitest';
import { isJsoncFile, parseFileChecked, parseJsonc, parseJsoncChecked } from '#src/source/parse-jsonc';

const errorOf = (path: string, text: string): string | null => parseFileChecked(path, text).error;

describe('JSON and JSONC as their tools read them (2.18, review 14)', () => {
  it('reads negative numbers and exponents, nested too', () => {
    expect(parseJsonc('{ "a": -1, "b": [-2.5], "c": { "d": -0.5e3 }, }')).toEqual({ a: -1, b: [-2.5], c: { d: -500 } });
  });

  it('reads comments and trailing commas, a closing comment without a line end too', () => {
    expect(parseJsoncChecked('{\n  // why\n  "a": 1,\n}')).toEqual({ value: { a: 1 }, error: null, offset: 0 });
    expect(errorOf('tsconfig.json', '{"compilerOptions":{}} // settings')).toBeNull();
    expect(errorOf('tsconfig.build.prod.json', '{\n  // prod\n  "extends": "./tsconfig.json"\n}')).toBeNull();
  });

  it('rejects in JSONC what TypeScript rejects: a misspelt word, bare or single-quoted keys, undefined, a hole, a plus sign', () => {
    const broken = ['{"strict":tru}', '{compilerOptions:{}}', "{'compilerOptions':{}}", '{"limit":undefined}', '{"x":[1,,2]}', '{"a":+3}'];
    expect(broken.map((text) => errorOf('tsconfig.json', text) !== null)).toEqual(broken.map(() => true));
  });

  it('takes the reader from one list: config files of JSONC tools, strict JSON for the rest', () => {
    const jsonc = [
      'tsconfig.app.json',
      'a/tsconfig.build.prod.json',
      'jsconfig.json',
      '.oxlintrc.json',
      'turbo.json',
      'biome.json',
      'knip.json',
      '.vscode/settings.json',
      '.devcontainer/devcontainer.json',
      'x.jsonc',
    ];
    const json = ['package.json', '.devcontainer/package.json', 'src/data.json', 'tsconfig.ts', 'app.json'];
    expect(jsonc.filter(isJsoncFile)).toEqual(jsonc);
    expect(json.filter(isJsoncFile)).toEqual([]);
    expect(errorOf('.devcontainer/package.json', '{"name":"x",}')).toBe('sondaki virgül');
    expect(errorOf('.oxlintrc.json', '{\n  // why\n  "rules": {},\n}')).toBeNull();
  });

  it('reads past a leading byte order mark in both readers, counting places from the file start (review 15)', () => {
    expect(errorOf('tsconfig.json', '\uFEFF{ "compilerOptions": {} }')).toBeNull();
    expect(errorOf('package.json', '\uFEFF{ "name": "x" }')).toBeNull();
    expect(parseFileChecked('tsconfig.json', '\uFEFF{ "a": tru }').offset).toBe('\uFEFF{ "a": '.length);
  });
});
