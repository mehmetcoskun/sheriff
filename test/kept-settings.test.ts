import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { lostOxlintSettings } from '#src/sync/kept-settings';

const SHERIFF_DIR = join(import.meta.dirname, '..');
const generated = { plugins: ['typescript'], rules: { eqeqeq: 'error' }, ignorePatterns: ['**/gql/**', '**/*.d.ts'], overrides: [] };

describe('lostOxlintSettings protections', () => {
  it('keeps nothing back when the old file holds only what sheriff wrote or would write', async () => {
    const current = { extends: ['./oxlint.node.json'], plugins: ['typescript'], ignorePatterns: ['src/gql/**', 'src/routeTree.gen.ts'], overrides: [] };
    expect(await lostOxlintSettings(current, generated, SHERIFF_DIR)).toEqual([]);
  });

  it('names a foreign extends, an ignore pattern sheriff did not generate, and a local override or plugin', async () => {
    const current = {
      extends: ['./oxlint.node.json', './team-base.json'],
      plugins: ['typescript', 'jest'],
      ignorePatterns: ['src/legacy/**'],
      overrides: [{ files: ['src/**/*.test.ts'], rules: { 'no-console': 'off' } }],
    };
    expect(await lostOxlintSettings(current, generated, SHERIFF_DIR)).toEqual([
      'extends: "./team-base.json"',
      `ignorePatterns: "src/legacy/**"; sheriff.json ignore'a taşınmalı`,
      'plugins: "jest"',
      'overrides: {"files":["src/**/*.test.ts"],"rules":{"no-console":"off"}}',
    ]);
  });
});
