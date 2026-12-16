import { existsSync, readdirSync, realpathSync } from 'node:fs';
import { basename, dirname, join, resolve } from 'node:path';
import type { ObjectExpression, Statement } from 'oxc-parser';
import { DEFAULT_EXPORT, EXPO_PACKAGE, MANIFEST_FILE, PRETTIER_PACKAGE, SHERIFF_PACKAGE } from '#src/source/known-names';
import { parseText } from '#src/source/parse-source';
import { readText } from '#src/source/read-text';
import type { App, Finding } from '#src/types';
import { readJsonObject } from './read-json';

const PRETTIER_CONFIG = '.prettierrc.mjs';
const OTHER_CONFIG = /^(\.prettierrc(\..+)?|prettier\.config\..+)$/;
const PACKAGE_SETTINGS: Record<string, SettingKind> = { 'sheriff/prettier': 'base', 'sheriff/prettier-tailwind': 'tailwind' };
const SETTING_FILES: Record<string, SettingKind> = { 'base.mjs': 'base', 'tailwind.mjs': 'tailwind' };
const ALLOWED_KEYS = new Set(['tailwindStylesheet', 'tailwindConfig']);
const EXPO_TAILWIND_CONFIG = './tailwind.config.js';
const ACCEPTED_FORMS =
  "kabul edilen biçimler: export { default } from 'sheriff/prettier' ya da import config from 'sheriff/prettier-tailwind'; export default { ...config, tailwindStylesheet: '…' }";

type SettingKind = 'base' | 'tailwind';
type PrettierShape = { setting: string; keys: Map<string, string> };

// A relative path counts when it reaches the setting file of any sheriff copy, so a global install works too.
async function settingKind(app: App, source: string): Promise<SettingKind | null> {
  const packaged = PACKAGE_SETTINGS[source];
  if (packaged) return packaged;
  const path = resolve(app.dir, source);
  const real = existsSync(path) ? realpathSync(path) : path;
  const manifest = await readJsonObject(join(dirname(dirname(real)), MANIFEST_FILE));
  const isSheriff = basename(dirname(real)) === PRETTIER_PACKAGE && manifest?.['name'] === SHERIFF_PACKAGE;
  return isSheriff ? (SETTING_FILES[basename(real)] ?? null) : null;
}

function spreadKeys(object: ObjectExpression, imports: Map<string, string>): PrettierShape | null {
  const spreads = object.properties.filter((property) => property.type === 'SpreadElement');
  const [spread] = spreads;
  // A second spread could override any sheriff setting, so exactly one is allowed and it must be the import.
  if (spreads.length !== 1 || spread?.type !== 'SpreadElement' || spread.argument.type !== 'Identifier') return null;
  const setting = imports.get(spread.argument.name);
  const keys = new Map<string, string>();
  for (const property of object.properties) {
    if (property.type === 'SpreadElement') continue;
    if (property.key.type !== 'Identifier' || property.value.type !== 'Literal' || property.computed) return null;
    keys.set(property.key.name, String(property.value.value));
  }
  return setting ? { setting, keys } : null;
}

function reExported(statement: Statement): PrettierShape | null {
  if (statement.type !== 'ExportNamedDeclaration' || !statement.source || statement.specifiers.length !== 1) return null;
  const [specifier] = statement.specifiers;
  const isDefault =
    specifier?.local.type === 'Identifier' &&
    specifier.local.name === DEFAULT_EXPORT &&
    specifier.exported.type === 'Identifier' &&
    specifier.exported.name === DEFAULT_EXPORT;
  return isDefault ? { setting: statement.source.value, keys: new Map() } : null;
}

function exportedDefault(statement: Statement, imports: Map<string, string>): PrettierShape | null {
  if (statement.type !== 'ExportDefaultDeclaration') return null;
  const declaration = statement.declaration;
  if (declaration.type === 'ObjectExpression') return spreadKeys(declaration, imports);
  const setting = declaration.type === 'Identifier' ? imports.get(declaration.name) : undefined;
  return setting ? { setting, keys: new Map() } : null;
}

// Allowed: a re-export of the setting, or its default import exported as is or spread once with the tailwind keys.
function shapeOf(body: Statement[]): PrettierShape | null {
  const imports = new Map<string, string>();
  const shapes: (PrettierShape | null)[] = [];
  for (const statement of body) {
    const specifier = statement.type === 'ImportDeclaration' && statement.specifiers.length === 1 ? statement.specifiers[0] : undefined;
    if (statement.type === 'ImportDeclaration' && specifier?.type === 'ImportDefaultSpecifier') imports.set(specifier.local.name, statement.source.value);
    else shapes.push(reExported(statement) ?? exportedDefault(statement, imports));
  }
  const [shape] = shapes;
  return shapes.length === 1 && shape ? shape : null;
}

async function otherConfigFindings(app: App): Promise<Finding[]> {
  const others = readdirSync(app.dir).filter((name) => OTHER_CONFIG.test(name) && name !== PRETTIER_CONFIG);
  const manifest = await readJsonObject(join(app.dir, MANIFEST_FILE));
  const fromManifest = manifest?.['prettier'] === undefined ? [] : ['package.json#prettier'];
  return [...others, ...fromManifest].map((name) => ({ file: name, text: `başka prettier ayarı olmamalı: ${name}` }));
}

async function shapeFindings(app: App, shape: PrettierShape | null): Promise<Finding[]> {
  if (!shape) return [{ file: PRETTIER_CONFIG, text: `yalnız sheriff'in prettier ayarı dışa aktarılır; ${ACCEPTED_FORMS}` }];
  const findings: Finding[] = [];
  const kind = await settingKind(app, shape.setting);
  if (!kind) findings.push({ file: PRETTIER_CONFIG, text: `sheriff'in prettier ayarını kullanmıyor: ${shape.setting}` });
  const extraKeys = [...shape.keys.keys()].filter((key) => !ALLOWED_KEYS.has(key));
  if (extraKeys.length > 0) findings.push({ file: PRETTIER_CONFIG, text: `izin verilmeyen prettier ayarı: ${extraKeys.join(', ')}` });
  const isTailwindExpo = kind === 'tailwind' && shape.keys.get('tailwindConfig') === EXPO_TAILWIND_CONFIG;
  if (app.dependencies.includes(EXPO_PACKAGE) && !isTailwindExpo) {
    findings.push({ file: PRETTIER_CONFIG, text: `Expo uygulamasında sheriff/prettier-tailwind + tailwindConfig: '${EXPO_TAILWIND_CONFIG}' olmalı` });
  }
  return findings;
}

export async function prettierConfigFindings(app: App): Promise<Finding[]> {
  const others = await otherConfigFindings(app);
  const path = join(app.dir, PRETTIER_CONFIG);
  if (!existsSync(path)) return [{ file: PRETTIER_CONFIG, text: `${PRETTIER_CONFIG} yok` }, ...others];
  const source = parseText(PRETTIER_CONFIG, await readText(path));
  return [...(await shapeFindings(app, shapeOf(source.program.body))), ...others];
}
