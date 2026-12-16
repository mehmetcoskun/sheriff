import { describe, expect, it } from 'vitest';
import { setsJestExpoPreset } from '#src/steps/config/jest-preset';

describe('setsJestExpoPreset', () => {
  it('reads the preset from the exported config in every usual form', () => {
    const forms = [
      ['jest.config.js', "module.exports = { preset: 'jest-expo' };"],
      ['jest.config.ts', "import type { Config } from 'jest';\nexport default { preset: 'jest-expo' } satisfies Config;"],
      ['jest.config.ts', "const config = { preset: 'jest-expo' };\nexport default config;"],
      ['jest.config.js', "const config = { preset: 'jest-expo' };\nmodule.exports = config;"],
    ];
    expect(forms.map(([path = '', text = '']) => setsJestExpoPreset(path, text))).toEqual([true, true, true, true]);
  });

  it('ignores a preset in a comment, in an object that is not exported, or under another key', () => {
    const forms = [
      ['jest.config.js', "// preset: 'jest-expo'\nmodule.exports = { preset: 'react-native' };"],
      ['jest.config.js', "const unused = { preset: 'jest-expo' };\nmodule.exports = { preset: 'react-native' };"],
      ['jest.config.js', "module.exports = { projects: [{ preset: 'jest-expo' }] };"],
      ['jest.config.js', "module.exports = { testPreset: 'jest-expo' };"],
    ];
    expect(forms.map(([path = '', text = '']) => setsJestExpoPreset(path, text))).toEqual([false, false, false, false]);
  });
});
