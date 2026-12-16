import { join } from 'node:path';
import { MANIFEST_FILE, SHERIFF_PACKAGE } from '#src/source/known-names';
import { isRecord, type JsonValue } from '#src/source/parse-jsonc';
import { readConfigObject } from '#src/steps/config/read-json';
import { lockFindings } from '#src/steps/tools/packages-step';
import type { Finding } from '#src/types';

// R11.1: only what runs and what is installed is held to sheriff; metadata (name, version, license, engines…) is free.
const DEPENDENCY_FIELDS = ['dependencies', 'optionalDependencies', 'peerDependencies'];
const CHECK_SCRIPT = 'check';
// The script itself is the command; anything around it (echo, || true) would let a red check pass.
const SHERIFF_CALL = /^(bunx\s+)?sheriff(\s+--?[\w-]+)*$/;

function keysOf(value: JsonValue | undefined): string[] {
  return isRecord(value) ? Object.keys(value) : [];
}

function shapeFindings(manifest: Record<string, JsonValue>): Finding[] {
  const problems: string[] = [];
  const scripts = isRecord(manifest['scripts']) ? manifest['scripts'] : {};
  const check = scripts[CHECK_SCRIPT];
  if (typeof check !== 'string' || !SHERIFF_CALL.test(check.trim())) problems.push('check betiği yalnız sheriff olmalı ("check": "sheriff")');
  const otherScripts = keysOf(manifest['scripts']).filter((name) => name !== CHECK_SCRIPT);
  if (otherScripts.length > 0) problems.push(`kökte check dışında betik olmaz: ${otherScripts.join(', ')}`);
  const devDependencies = keysOf(manifest['devDependencies']);
  if (!devDependencies.includes(SHERIFF_PACKAGE)) problems.push('devDependencies sheriff içermeli');
  const others = [...devDependencies.filter((name) => name !== SHERIFF_PACKAGE), ...DEPENDENCY_FIELDS.flatMap((field) => keysOf(manifest[field]))];
  if (others.length > 0) problems.push(`kök bağımlılığı yalnız sheriff olabilir: ${others.join(', ')}`);
  return problems.map((text) => ({ file: MANIFEST_FILE, text }));
}

// A root that is not an app only wires sheriff in; anything more belongs to an app. Its lockfile is checked here once for every workspace.
export async function rootManifestFindings(root: string): Promise<Finding[]> {
  const manifest = await readConfigObject(join(root, MANIFEST_FILE));
  if (typeof manifest === 'string') return [{ file: MANIFEST_FILE, text: `kök package.json ${manifest} (check betiği ve sheriff devDependency olmalı)` }];
  return [...shapeFindings(manifest), ...(await lockFindings(root, true))];
}
