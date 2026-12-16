import { existsSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { EXPO_PACKAGE, MANIFEST_FILE, SHERIFF_PACKAGE } from '#src/source/known-names';
import { isRecord } from '#src/source/parse-jsonc';
import { readText } from '#src/source/read-text';
import { parseShell, ShellSyntaxError } from '#src/source/shell-script';
import type { App, Finding } from '#src/types';
import { JEST_EXPO, setsJestExpoPreset } from './jest-preset';
import { readJsonObject } from './read-json';

// KK 55: sheriff brings knip itself and searches for copies on its own; a copy of either tool inside the app drifts from the shared settings.
const SHERIFF_TOOLS = new Map([
  ['knip', 'sheriff kendisi getirir'],
  ['jscpd', 'kopya kodu sheriff kendisi arar'],
]);
const PRETTIER_REASON = 'sheriff kendisi getirir';
// Every way a Prettier plugin is published: `prettier-plugin-x`, `@scope/prettier-plugin-x` (or a bare `@scope/prettier-plugin`) and Prettier's own `@prettier/plugin-x`.
const PRETTIER_PLUGIN = /^(@[^/]+\/)?prettier-plugin(-|$)|^@prettier\/plugin-/;
const ESLINT_CONFIG = /^(eslint\.config\.[cm]?[jt]s|\.eslintrc(\.\w+)?)$/;
const OLD_LINT_COMMAND = /\b(expo lint|eslint)\b/;
const ESLINT_PACKAGE = /^(eslint|typescript-eslint)$|^eslint-(config|plugin)-|^@eslint\/|^@typescript-eslint\/|\/eslint-(config|plugin)(-|$)/;
const EXPO_FORBIDDEN = ['@testing-library/react-native', 'vitest'];
const MAESTRO_DIRS = ['maestro', '.maestro'];
const JEST_CONFIG = /^jest\.config\.[cm]?[jt]s$/;
// KK 10: an Expo app runs as a development build, not in Expo Go; its platform scripts build it locally.
const DEV_CLIENT = 'expo-dev-client';
const PLATFORM_SCRIPTS = ['ios', 'android'];
// R12.3: what may stand before `expo run:<platform>`: environment settings (`APP_VARIANT=dev`), a package runner and its options.
const ENV_SETTING = /^[A-Za-z_]\w*=/;
const RUNNERS = [['npx'], ['bunx'], ['bun', 'x'], ['pnpm', 'dlx'], ['pnpm', 'exec'], ['yarn']];
const OPTION = /^-/;
const EXPO = 'expo';

async function toolFindings(app: App): Promise<Finding[]> {
  // Sheriff itself is where these tools belong; it is known by its package name, so a copy of its commit counts too.
  if ((await readJsonObject(join(app.dir, MANIFEST_FILE)))?.['name'] === SHERIFF_PACKAGE) return [];
  const installed = app.dependencies.filter((name) => SHERIFF_TOOLS.has(name) || PRETTIER_PLUGIN.test(name));
  return installed.map((name) => ({ file: MANIFEST_FILE, text: `${name} uygulamaya kurulmaz; ${SHERIFF_TOOLS.get(name) ?? PRETTIER_REASON}` }));
}

function eslintFindings(app: App): Finding[] {
  const configs = readdirSync(app.dir).filter((name) => ESLINT_CONFIG.test(name));
  const packages = app.dependencies.filter((name) => ESLINT_PACKAGE.test(name));
  const scripts = Object.entries(app.scripts).filter(([, command]) => OLD_LINT_COMMAND.test(command));
  return [
    ...configs.map((name) => ({ file: name, text: 'eslint kullanılmaz; lint sheriff ile oxlint' })),
    ...packages.map((name) => ({ file: MANIFEST_FILE, text: `eslint kullanılmaz; paket kaldırılmalı: ${name}` })),
    ...scripts.map(([name, command]) => ({ file: MANIFEST_FILE, text: `eslint / expo lint kullanılmaz (betik ${name}: ${command})` })),
  ];
}

async function hasJestExpoPreset(dir: string): Promise<boolean> {
  const manifest = await readJsonObject(join(dir, MANIFEST_FILE));
  const jest = manifest?.['jest'];
  if (isRecord(jest) && jest['preset'] === JEST_EXPO) return true;
  const configs = readdirSync(dir).filter((name) => JEST_CONFIG.test(name));
  const texts = await Promise.all(configs.map(async (name) => setsJestExpoPreset(name, await readText(join(dir, name)))));
  return texts.includes(true);
}

// The words after the settings and the runner: `APP_VARIANT=dev bun x expo run:ios` is `expo run:ios`.
function commandAfterRunner(words: string[]): string[] {
  const rest = words.slice(words.findIndex((word) => !ENV_SETTING.test(word)));
  const runner = RUNNERS.find((parts) => parts.every((part, index) => rest[index] === part));
  const after = rest.slice(runner?.length ?? 0);
  return runner ? after.slice(after.findIndex((word) => !OPTION.test(word))) : after;
}

function isLocalBuild(script: string, platform: string): boolean {
  try {
    const commands = parseShell(script).flatMap((andOr) => andOr.pipelines.flat());
    return commands.some((command) => {
      const [name, action] = command.kind === 'simple' ? commandAfterRunner(command.words) : [];
      return name === EXPO && action === `run:${platform}`;
    });
  } catch (error) {
    if (error instanceof ShellSyntaxError) return false;
    throw error;
  }
}

function devBuildFindings(app: App): Finding[] {
  const findings = app.dependencies.includes(DEV_CLIENT)
    ? []
    : [{ file: MANIFEST_FILE, text: `Expo uygulaması geliştirme derlemesiyle çalışır: ${DEV_CLIENT} bağımlılığı olmalı` }];
  const wrong = PLATFORM_SCRIPTS.filter((name) => {
    const command = app.scripts[name];
    return command !== undefined && !isLocalBuild(command, name);
  });
  return [
    ...findings,
    ...wrong.map((name) => ({ file: MANIFEST_FILE, text: `${name} betiği yerel derleme olmalı: expo run:${name} (şu an: ${app.scripts[name] ?? ''})` })),
  ];
}

// Expo apps test logic with jest-expo only; component tests and Maestro flows are not part of the setup.
async function expoFindings(app: App): Promise<Finding[]> {
  if (!app.dependencies.includes(EXPO_PACKAGE)) return [];
  const forbidden = EXPO_FORBIDDEN.filter((name) => app.dependencies.includes(name));
  const findings = forbidden.map((name) => ({ file: MANIFEST_FILE, text: `Expo uygulamasında ${name} kullanılmaz; test yalnız jest + jest-expo` }));
  const hasWrongJestPreset = app.dependencies.includes('jest') && !(await hasJestExpoPreset(app.dir));
  if (hasWrongJestPreset) findings.push({ file: MANIFEST_FILE, text: 'Expo uygulamasında jest, jest-expo preset ile çalışır' });
  const maestro = MAESTRO_DIRS.filter((name) => existsSync(join(app.dir, name)));
  return [...findings, ...maestro.map((name) => ({ file: name, text: 'Maestro testi kullanılmaz' })), ...devBuildFindings(app)];
}

export async function toolConfigFindings(app: App): Promise<Finding[]> {
  return [...(await toolFindings(app)), ...eslintFindings(app), ...(await expoFindings(app))];
}
