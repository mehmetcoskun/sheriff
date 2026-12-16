import { existsSync, readdirSync, realpathSync } from 'node:fs';
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { Visitor, type PropertyKey } from 'oxc-parser';
import { isRecord } from '#src/source/parse-jsonc';
import { parseText } from '#src/source/parse-source';
import { SHERIFF_ROOT } from '#src/source/sheriff-root';
import type { App, Finding } from '#src/types';
import { readJsonObject } from './read-json';

// Sheriff brings these itself; a copy inside the app drifts from the shared settings.
const SHERIFF_TOOLS = new Set(['knip', 'jscpd']);
const PRETTIER_PLUGIN = /(^|\/)prettier-plugin-/;
const ESLINT_CONFIG = /^(eslint\.config\.[cm]?[jt]s|\.eslintrc(\.\w+)?)$/;
const OLD_LINT_COMMAND = /\b(expo lint|eslint)\b/;
const ESLINT_PACKAGE = /^(eslint|typescript-eslint)$|^eslint-(config|plugin)-|^@eslint\/|^@typescript-eslint\/|\/eslint-(config|plugin)(-|$)/;
const EXPO_FORBIDDEN = ['@testing-library/react-native', 'vitest'];
const MAESTRO_DIRS = ['maestro', '.maestro'];
const JEST_CONFIG = /^jest\.config\.[cm]?[jt]s$/;
const JEST_EXPO = 'jest-expo';

function toolFindings(app: App): Finding[] {
  // Sheriff itself is where these tools belong.
  if (realpathSync(app.dir) === realpathSync(SHERIFF_ROOT)) return [];
  const installed = app.dependencies.filter((name) => SHERIFF_TOOLS.has(name) || PRETTIER_PLUGIN.test(name));
  return installed.map((name) => ({ file: 'package.json', text: `${name} uygulamaya kurulmaz; sheriff kendisi getirir` }));
}

function eslintFindings(app: App): Finding[] {
  const configs = readdirSync(app.dir).filter((name) => ESLINT_CONFIG.test(name));
  const packages = app.dependencies.filter((name) => ESLINT_PACKAGE.test(name));
  const scripts = Object.entries(app.scripts).filter(([, command]) => OLD_LINT_COMMAND.test(command));
  return [
    ...configs.map((name) => ({ file: name, text: 'eslint kullanılmaz; lint sheriff ile oxlint' })),
    ...packages.map((name) => ({ file: 'package.json', text: `eslint kullanılmaz; paket kaldırılmalı: ${name}` })),
    ...scripts.map(([name, command]) => ({ file: 'package.json', text: `eslint / expo lint kullanılmaz (betik ${name}: ${command})` })),
  ];
}

function propertyKey(key: PropertyKey): string | null {
  if (key.type === 'Identifier') return key.name;
  return key.type === 'Literal' && typeof key.value === 'string' ? key.value : null;
}

// The preset is read from the syntax tree, so a commented-out preset does not count.
function setsJestExpoPreset(path: string, text: string): boolean {
  let isFound = false;
  new Visitor({
    Property(node) {
      const key = propertyKey(node.key);
      if (key === 'preset' && node.value.type === 'Literal' && node.value.value === JEST_EXPO) isFound = true;
    },
  }).visit(parseText(path, text).program);
  return isFound;
}

async function hasJestExpoPreset(dir: string): Promise<boolean> {
  const manifest = await readJsonObject(join(dir, 'package.json'));
  const jest = manifest?.['jest'];
  if (isRecord(jest) && jest['preset'] === JEST_EXPO) return true;
  const configs = readdirSync(dir).filter((name) => JEST_CONFIG.test(name));
  const texts = await Promise.all(configs.map(async (name) => setsJestExpoPreset(name, await readFile(join(dir, name), 'utf8'))));
  return texts.includes(true);
}

// Expo apps test logic with jest-expo only; component tests and Maestro flows are not part of the setup.
async function expoFindings(app: App): Promise<Finding[]> {
  if (!app.dependencies.includes('expo')) return [];
  const forbidden = EXPO_FORBIDDEN.filter((name) => app.dependencies.includes(name));
  const findings = forbidden.map((name) => ({ file: 'package.json', text: `Expo uygulamasında ${name} kullanılmaz; test yalnız jest + jest-expo` }));
  const hasWrongJestPreset = app.dependencies.includes('jest') && !(await hasJestExpoPreset(app.dir));
  if (hasWrongJestPreset) findings.push({ file: 'package.json', text: 'Expo uygulamasında jest, jest-expo preset ile çalışır' });
  const maestro = MAESTRO_DIRS.filter((name) => existsSync(join(app.dir, name)));
  return [...findings, ...maestro.map((name) => ({ file: name, text: 'Maestro testi kullanılmaz' }))];
}

export async function toolConfigFindings(app: App): Promise<Finding[]> {
  return [...toolFindings(app), ...eslintFindings(app), ...(await expoFindings(app))];
}
