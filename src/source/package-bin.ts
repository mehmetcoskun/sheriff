import { existsSync, readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { MANIFEST_FILE, NODE_MODULES } from './known-names';
import { isRecord, parseJsonc } from './parse-jsonc';

// Walking up from sheriff itself finds its tools whether bun hoisted them to the project root or kept them nested.
export function packageDir(name: string): string {
  for (let dir = import.meta.dirname; dir !== dirname(dir); dir = dirname(dir)) {
    const candidate = join(dir, NODE_MODULES, name);
    if (existsSync(join(candidate, MANIFEST_FILE))) return candidate;
  }
  throw new Error(`${name} paketi bulunamadı`);
}

// Tools come from this package's own dependencies, so an app needs none of them installed.
export function packageBin(name: string, relativeBin: string): string {
  return join(packageDir(name), relativeBin);
}

// Some packages expose no main entry, so their binary is found through the manifest's own bin field.
export function manifestBin(name: string, binName: string): string {
  const dir = packageDir(name);
  const manifest = parseJsonc(readFileSync(join(dir, MANIFEST_FILE), 'utf8'));
  const bin = isRecord(manifest) ? manifest['bin'] : undefined;
  const path = isRecord(bin) ? bin[binName] : undefined;
  if (typeof path !== 'string') throw new Error(`${name} paketinde ${binName} komutu yok`);
  return join(dir, path);
}
