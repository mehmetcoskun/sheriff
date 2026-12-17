import type { AstroSource } from '#src/source/astro-source';
import type { Alias, Finding } from '#src/types';
import { commentFindings } from './comments';
import { importFindings } from './imports';
import type { ModuleResolver } from './module-resolver';

// An Astro file's code blocks follow the import and comment rules of any module; its template comments follow the comment rules.
export function astroFindings(source: AstroSource, aliases: Alias[], resolve: ModuleResolver): Finding[] {
  const { template } = source;
  return [
    ...source.errors.map((error) => ({ file: template.path, ...template.at(error.offset), text: `Astro okuyamıyor: ${error.message}` })),
    ...source.blocks.flatMap((block) => [...importFindings(block, aliases, resolve), ...commentFindings(block)]),
    ...commentFindings(template),
  ];
}
