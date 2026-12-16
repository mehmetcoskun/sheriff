import { parseSource, type ParsedSource } from '#src/source/parse-source';
import { sourceFiles } from '#src/source/source-files';
import { moduleResolver } from '#src/steps/structure/module-resolver';
import type { App } from '#src/types';
import { codeIndex } from './code-index';
import { collectKeyUsages, emptyUsages, type KeyUsages } from './key-usages';

export async function appSources(app: App): Promise<ParsedSource[]> {
  return Promise.all((await sourceFiles(app)).map((path) => parseSource(app, path)));
}

// The whole app is read first, since a key may sit in a constant another file exports.
export function keyUsagesOf(app: App, sources: ParsedSource[]): KeyUsages {
  const usages = emptyUsages();
  const index = codeIndex(sources, app.aliases, moduleResolver(app.dir));
  for (const file of index.files.values()) collectKeyUsages(file, index, usages);
  return usages;
}
