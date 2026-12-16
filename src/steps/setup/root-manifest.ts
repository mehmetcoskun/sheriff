import { existsSync } from 'node:fs';
import { join } from 'node:path';
import { SHERIFF_PACKAGE } from '#src/source/known-names';
import { isRecord, type JsonValue } from '#src/source/parse-jsonc';
import { readConfigObject } from '#src/steps/config/read-json';
import { dryRun } from '#src/steps/tools/packages-step';
import type { Finding } from '#src/types';

const ROOT_MANIFEST = 'package.json';
const FREE_KEYS = new Set(['name', 'private', 'type', 'workspaces', 'scripts', 'devDependencies', 'dependencies']);
const CHECK_SCRIPT = 'check';
// The script itself is the command; anything around it (echo, || true) would let a red check pass.
const SHERIFF_CALL = /^(bunx\s+)?sheriff(\s+--?[\w-]+)*$/;

function keysOf(value: JsonValue | undefined): string[] {
  return isRecord(value) ? Object.keys(value) : [];
}

function shapeFindings(manifest: Record<string, JsonValue>): Finding[] {
  const problems: string[] = [];
  const extraKeys = Object.keys(manifest).filter((key) => !FREE_KEYS.has(key));
  if (extraKeys.length > 0) problems.push(`yalnız name/private/type/workspaces, check betiği ve sheriff olabilir; fazladan: ${extraKeys.join(', ')}`);
  const scripts = isRecord(manifest['scripts']) ? manifest['scripts'] : {};
  const check = scripts[CHECK_SCRIPT];
  if (typeof check !== 'string' || !SHERIFF_CALL.test(check.trim())) problems.push('check betiği yalnız sheriff olmalı ("check": "sheriff")');
  const otherScripts = keysOf(manifest['scripts']).filter((name) => name !== CHECK_SCRIPT);
  if (otherScripts.length > 0) problems.push(`kökte check dışında betik olmaz: ${otherScripts.join(', ')}`);
  const devDependencies = keysOf(manifest['devDependencies']);
  if (!devDependencies.includes(SHERIFF_PACKAGE)) problems.push('devDependencies sheriff içermeli');
  const others = [...devDependencies.filter((name) => name !== SHERIFF_PACKAGE), ...keysOf(manifest['dependencies'])];
  if (others.length > 0) problems.push(`kök bağımlılığı yalnız sheriff olabilir: ${others.join(', ')}`);
  return problems.map((text) => ({ file: ROOT_MANIFEST, text }));
}

// A root that is not an app only wires sheriff in; anything more belongs to an app. Its lockfile is checked here once for every workspace.
export async function rootManifestFindings(root: string): Promise<Finding[]> {
  const manifest = await readConfigObject(join(root, ROOT_MANIFEST));
  if (typeof manifest === 'string') return [{ file: ROOT_MANIFEST, text: `kök package.json ${manifest} (check betiği ve sheriff devDependency olmalı)` }];
  if (!existsSync(join(root, 'bun.lock')))
    return [...shapeFindings(manifest), { file: 'bun.lock', text: 'kökte bun.lock yok; sheriff bun add -d ile kurulmalı' }];
  return [...shapeFindings(manifest), ...(await dryRun(root))];
}
