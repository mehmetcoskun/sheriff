import { detectRouter, type Router } from '#src/apps/router';
import { parseSource, type ParsedSource } from '#src/source/parse-source';
import { sourceFiles } from '#src/source/source-files';
import type { App, Finding, Step } from '#src/types';
import { commentFindings } from './comments';
import { componentFindings } from './components';
import { hookFindings } from './hooks';
import { importFindings } from './imports';
import { magicNumberFindings } from './magic-numbers';
import { isRouteFile, namingFindings } from './naming';
import { paramFindings } from './params';
import { queryHookFindings } from './query-hooks';
import { singleLetterFindings } from './single-letters';
import { translatorTypes, type TranslatorTypes } from './translator-types';

type AppFacts = { translators: TranslatorTypes; router: Router | null };

function sourceFindings(app: App, source: ParsedSource, facts: AppFacts): Finding[] {
  return [
    ...namingFindings(source.path, facts.router),
    ...(app.hasReact ? componentFindings(source, isRouteFile(source.path, facts.router)) : []),
    ...hookFindings(source),
    ...queryHookFindings(source),
    ...importFindings(source, app.aliases),
    ...commentFindings(source),
    ...paramFindings(source),
    ...magicNumberFindings(source),
    ...singleLetterFindings(source, facts.translators),
  ];
}

export const structureStep: Step = {
  key: 'structure',
  title: 'Dosya/klasör adları, dosya başına bileşen, hook, import, yorum, parametre, sayı ve ad düzeni',
  run: async (app) => {
    if (app.sourceDirs.length === 0) return { reason: 'kaynak klasörü yok' };
    const files = await sourceFiles(app);
    const sources = await Promise.all(files.map((path) => parseSource(app.dir, path)));
    // A translator type may be declared in one file and used in another, so the whole app is read first.
    const facts = { translators: translatorTypes(sources), router: await detectRouter(app) };
    return sources.flatMap((source) => sourceFindings(app, source, facts));
  },
};
