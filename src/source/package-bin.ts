import { existsSync, readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { dirname, join } from 'node:path';

const require = createRequire(import.meta.url);

function packageDir(name: string): string {
  let dir = dirname(require.resolve(name));
  while (dir !== dirname(dir)) {
    const manifestPath = join(dir, 'package.json');
    if (existsSync(manifestPath) && JSON.parse(readFileSync(manifestPath, 'utf8')).name === name) return dir;
    dir = dirname(dir);
  }
  throw new Error(`${name} paketi bulunamadı`);
}

// Tools come from this package's own dependencies, so an app needs none of them installed.
export function packageBin(name: string, relativeBin: string): string {
  return join(packageDir(name), relativeBin);
}
