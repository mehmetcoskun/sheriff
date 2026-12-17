import { existsSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { settingKind, shapeOf, type PrettierShape } from '#src/profile/legacy-prettier';
import { EXPO_PACKAGE, MANIFEST_FILE } from '#src/source/known-names';
import { parseText } from '#src/source/parse-source';
import { readText } from '#src/source/read-text';
import type { App, Finding } from '#src/types';
import { readJsonObject } from './read-json';

const PRETTIER_CONFIG = '.prettierrc.mjs';
const OTHER_CONFIG = /^(\.prettierrc(\..+)?|prettier\.config\..+)$/;
const ALLOWED_KEYS = new Set(['tailwindStylesheet', 'tailwindConfig']);
const EXPO_TAILWIND_CONFIG = './tailwind.config.js';
const ACCEPTED_FORMS =
  "kabul edilen biçimler: export { default } from 'sheriff/prettier' ya da import config from 'sheriff/prettier-tailwind'; export default { ...config, tailwindStylesheet: '…' }";

async function otherConfigFindings(app: App): Promise<Finding[]> {
  const others = readdirSync(app.dir).filter((name) => OTHER_CONFIG.test(name) && name !== PRETTIER_CONFIG);
  const manifest = await readJsonObject(join(app.dir, MANIFEST_FILE));
  const fromManifest = manifest?.['prettier'] === undefined ? [] : ['package.json#prettier'];
  return [...others, ...fromManifest].map((name) => ({ file: name, text: `başka prettier ayarı olmamalı: ${name}` }));
}

async function shapeFindings(app: App, shape: PrettierShape | null): Promise<Finding[]> {
  if (!shape) return [{ file: PRETTIER_CONFIG, text: `yalnız sheriff'in prettier ayarı dışa aktarılır; ${ACCEPTED_FORMS}` }];
  const findings: Finding[] = [];
  const kind = await settingKind(app.dir, shape.setting);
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
