import { fileURLToPath } from 'node:url';
import { readText } from '#src/source/read-text';

// Sheriff's own copy of the Astro sorter plugin: the referee loads it, and sync writes its text into the app unchanged.
export const ASTRO_SORTER_PATH = fileURLToPath(import.meta.resolve('./prettier-astro.mjs'));

export function astroSorterText(): Promise<string> {
  return readText(ASTRO_SORTER_PATH);
}
