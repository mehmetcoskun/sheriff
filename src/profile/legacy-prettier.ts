import { existsSync, realpathSync } from 'node:fs';
import { basename, dirname, join, resolve } from 'node:path';
import type { ObjectExpression, Statement } from 'oxc-parser';
import { DEFAULT_EXPORT, MANIFEST_FILE, PRETTIER_PACKAGE, SHERIFF_PACKAGE } from '#src/source/known-names';
import { parseText } from '#src/source/parse-source';
import { readText } from '#src/source/read-text';
import { readJsonObject } from '#src/steps/config/read-json';

export const LEGACY_PRETTIER_CONFIG = '.prettierrc.mjs';
const PACKAGE_SETTINGS: Record<string, SettingKind> = { 'sheriff/prettier': 'base', 'sheriff/prettier-tailwind': 'tailwind' };
const SETTING_FILES: Record<string, SettingKind> = { 'base.mjs': 'base', 'tailwind.mjs': 'tailwind' };

export type SettingKind = 'base' | 'tailwind';
// The old one-line setting: sheriff's shared Prettier setting re-exported, or spread once with the app's own keys.
export type PrettierShape = { setting: string; keys: Map<string, string> };

// A relative path counts when it reaches the setting file of any sheriff copy, so a global install works too.
export async function settingKind(appDir: string, source: string): Promise<SettingKind | null> {
  const packaged = PACKAGE_SETTINGS[source];
  if (packaged) return packaged;
  const path = resolve(appDir, source);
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
export function shapeOf(body: Statement[]): PrettierShape | null {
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

// The old setting file, read without running it: null when there is none, and `shape: null` when it is anything but sheriff's own form.
export async function readLegacyPrettier(appDir: string): Promise<{ shape: PrettierShape | null; kind: SettingKind | null } | null> {
  const path = join(appDir, LEGACY_PRETTIER_CONFIG);
  if (!existsSync(path)) return null;
  const shape = shapeOf(parseText(LEGACY_PRETTIER_CONFIG, await readText(path)).program.body);
  return { shape, kind: shape ? await settingKind(appDir, shape.setting) : null };
}
