import { parseSource, type ParsedSource } from '#src/source/parse-source';
import { sourceFiles } from '#src/source/source-files';
import type { App, Finding, Step } from '#src/types';
import { commentFindings } from './comments';
import { componentFindings } from './components';
import { hookFindings } from './hooks';
import { importFindings } from './imports';
import { magicNumberFindings } from './magic-numbers';
import { namingFindings } from './naming';
import { paramFindings } from './params';
import { queryHookFindings } from './query-hooks';
import { singleLetterFindings } from './single-letters';

function sourceFindings(app: App, source: ParsedSource): Finding[] {
  return [
    ...(app.hasReact ? componentFindings(source) : []),
    ...hookFindings(source),
    ...queryHookFindings(source),
    ...importFindings(source, app.aliases),
    ...commentFindings(source),
    ...paramFindings(source),
    ...magicNumberFindings(source),
    ...singleLetterFindings(source),
  ];
}

export const structureStep: Step = {
  key: 'structure',
  title: 'Dosya/klasör adları, dosya başına bileşen, hook, import, yorum, parametre, sayı ve ad düzeni',
  run: async (app) => {
    if (app.sourceDirs.length === 0) return { reason: 'kaynak klasörü yok' };
    const files = await sourceFiles(app);
    const perFile = await Promise.all(files.map(async (path) => [...namingFindings(path), ...sourceFindings(app, await parseSource(app.dir, path))]));
    return perFile.flat();
  },
};
