import { existsSync } from 'node:fs';
import { join } from 'node:path';
import { ASTRO_PACKAGE } from '#src/source/known-names';
import type { App, Finding } from '#src/types';

const ASTRO_TYPES = '.astro/types.d.ts';

// An Astro app's virtual modules (`astro:content`) are typed by a file `astro sync` writes and git ignores; without it, types and lint fail for a reason they cannot name.
export function missingAstroTypes(app: App): Finding[] {
  if (!app.dependencies.includes(ASTRO_PACKAGE) || existsSync(join(app.dir, ASTRO_TYPES))) return [];
  return [{ file: ASTRO_TYPES, text: 'Astro tipleri üretilmemiş; uygulamada `bunx astro sync` çalıştır, tip ve lint denetimi bundan sonra anlamlı' }];
}
