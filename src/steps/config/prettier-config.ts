import { existsSync, readdirSync, realpathSync } from 'node:fs';
import { readFile } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import type { ObjectExpression, Statement } from 'oxc-parser';
import { parseText } from '#src/source/parse-source';
import { SHERIFF_ROOT } from '#src/source/sheriff-root';
import type { App, Finding } from '#src/types';
import { readJsonObject } from './read-json';

const CONFIG_FILE = '.prettierrc.mjs';
const OTHER_CONFIGS = [
  '.prettierrc',
  '.prettierrc.json',
  '.prettierrc.json5',
  '.prettierrc.yaml',
  '.prettierrc.yml',
  '.prettierrc.toml',
  '.prettierrc.js',
  '.prettierrc.cjs',
];
const OTHER_CONFIG_PREFIX = 'prettier.config.';
const PACKAGE_SETTINGS: Record<string, string> = { 'sheriff/prettier': 'prettier/base.mjs', 'sheriff/prettier-tailwind': 'prettier/tailwind.mjs' };
const TAILWIND_SETTING = 'prettier/tailwind.mjs';
const ALLOWED_KEYS = new Set(['tailwindStylesheet', 'tailwindConfig']);
const EXPO_TAILWIND_CONFIG = './tailwind.config.js';

type PrettierShape = { setting: string; keys: Map<string, string> } | null;

function settingFile(app: App, source: string): string {
  const packaged = PACKAGE_SETTINGS[source];
  const path = packaged ? join(SHERIFF_ROOT, packaged) : resolve(app.dir, source);
  return existsSync(path) ? realpathSync(path) : path;
}

function spreadKeys(object: ObjectExpression, imports: Map<string, string>): PrettierShape {
  let setting = '';
  const keys = new Map<string, string>();
  for (const property of object.properties) {
    if (property.type === 'SpreadElement' && property.argument.type === 'Identifier') setting = imports.get(property.argument.name) ?? '';
    else if (property.type === 'Property' && property.key.type === 'Identifier' && property.value.type === 'Literal')
      keys.set(property.key.name, String(property.value.value));
    else return null;
  }
  return setting ? { setting, keys } : null;
}

// Allowed shapes: `export { default } from '<setting>'` or `import x from '<setting>'; export default { ...x, tailwindStylesheet: '…' }`.
function shapeOf(body: Statement[]): PrettierShape {
  const imports = new Map<string, string>();
  let shape: PrettierShape = null;
  for (const statement of body) {
    if (statement.type === 'ImportDeclaration' && statement.specifiers[0]?.type === 'ImportDefaultSpecifier')
      imports.set(statement.specifiers[0].local.name, statement.source.value);
    else if (statement.type === 'ExportNamedDeclaration' && statement.source && statement.specifiers.length === 1)
      shape = { setting: statement.source.value, keys: new Map() };
    else if (statement.type === 'ExportDefaultDeclaration' && statement.declaration.type === 'ObjectExpression')
      shape = spreadKeys(statement.declaration, imports);
    else return null;
  }
  return shape;
}

async function otherConfigFindings(app: App): Promise<Finding[]> {
  const others = readdirSync(app.dir).filter((name) => OTHER_CONFIGS.includes(name) || name.startsWith(OTHER_CONFIG_PREFIX));
  const manifest = await readJsonObject(join(app.dir, 'package.json'));
  const fromManifest = manifest?.['prettier'] === undefined ? [] : ['package.json#prettier'];
  return [...others, ...fromManifest].map((name) => ({ file: name, text: `başka prettier ayarı olmamalı: ${name}` }));
}

function shapeFindings(app: App, shape: PrettierShape, isExpo: boolean): Finding[] {
  if (!shape)
    return [
      { file: CONFIG_FILE, text: "yalnız sheriff/prettier ya da sheriff/prettier-tailwind'ı dışa aktarabilir, tailwindStylesheet/tailwindConfig ekleyebilir" },
    ];
  const findings: Finding[] = [];
  const setting = settingFile(app, shape.setting);
  const sheriffSettings = Object.values(PACKAGE_SETTINGS).map((path) => realpathSync(join(SHERIFF_ROOT, path)));
  if (!sheriffSettings.includes(setting)) findings.push({ file: CONFIG_FILE, text: `sheriff'in prettier ayarını kullanmıyor: ${shape.setting}` });
  const extraKeys = [...shape.keys.keys()].filter((key) => !ALLOWED_KEYS.has(key));
  if (extraKeys.length > 0) findings.push({ file: CONFIG_FILE, text: `izin verilmeyen prettier ayarı: ${extraKeys.join(', ')}` });
  const isTailwindExpo = setting === realpathSync(join(SHERIFF_ROOT, TAILWIND_SETTING)) && shape.keys.get('tailwindConfig') === EXPO_TAILWIND_CONFIG;
  if (isExpo && !isTailwindExpo)
    findings.push({ file: CONFIG_FILE, text: `Expo uygulamasında sheriff/prettier-tailwind + tailwindConfig: '${EXPO_TAILWIND_CONFIG}' olmalı` });
  return findings;
}

export async function prettierConfigFindings(app: App): Promise<Finding[]> {
  const others = await otherConfigFindings(app);
  const path = join(app.dir, CONFIG_FILE);
  if (!existsSync(path)) return [{ file: CONFIG_FILE, text: `${CONFIG_FILE} yok` }, ...others];
  const source = parseText(CONFIG_FILE, await readFile(path, 'utf8'));
  return [...shapeFindings(app, shapeOf(source.program.body), app.dependencies.includes('expo')), ...others];
}
