import { detectRouter, type Router } from '#src/apps/router';
import { ASTRO_FILE, readAstro } from '#src/source/astro-source';
import { NO_SOURCE_DIRS, PROJECT_CONFIG_FILE } from '#src/source/known-names';
import { parseSource, type ParsedSource } from '#src/source/parse-source';
import { projectFiles, userIgnoredFiles } from '#src/source/project-files';
import { SOURCE_FILE, sourceFiles } from '#src/source/source-files';
import { codeIndex } from '#src/steps/i18n/code-index';
import type { App, Finding, Step } from '#src/types';
import { astroFindings } from './astro-files';
import { commentFindings } from './comments';
import { componentFindings } from './components';
import { duplicateQueryFindings } from './duplicate-queries';
import { emptyTestFindings } from './empty-tests';
import { englishNameFindings } from './english-names';
import { hookFindings } from './hooks';
import { importFindings } from './imports';
import { jsonFileFindings } from './json-files';
import { magicNumberFindings } from './magic-numbers';
import { migrationAppFindings } from './migration-scripts';
import { migrationCodeFindings } from './migrations';
import { moduleResolver, type ModuleResolver } from './module-resolver';
import { isRouteFile, namingFindings } from './naming';
import { nativeEntries, nativeFolderFindings } from './native-folders';
import { declarationCommentFindings, formatSuppressionFindings } from './other-comments';
import { paramFindings } from './params';
import { queryHookFindings } from './query-hooks';
import { contractExemptions } from './sdk-contracts';
import { sharedConstantFindings } from './shared-constants';
import { singleLetterFindings } from './single-letters';
import { syntaxErrorFindings } from './syntax-errors';
import { translatorTypes, type TranslatorTypes } from './translator-types';

type AppFacts = { translators: TranslatorTypes; router: Router | null; resolve: ModuleResolver; contracts: Map<string, Set<number>> };

function sourceFindings(app: App, source: ParsedSource, facts: AppFacts): Finding[] {
  return [
    ...syntaxErrorFindings(source),
    ...namingFindings(source.path, facts.router),
    ...(app.hasReact ? componentFindings(source, isRouteFile(source.path, facts.router)) : []),
    ...hookFindings(source),
    ...queryHookFindings(source),
    ...importFindings(source, app.aliases, facts.resolve),
    ...commentFindings(source),
    ...paramFindings(source, facts.contracts.get(source.path)),
    ...magicNumberFindings(source),
    ...singleLetterFindings(source, facts.translators),
    ...emptyTestFindings(source),
    ...englishNameFindings(source),
  ];
}

export const structureStep: Step = {
  key: 'structure',
  title:
    'Dosya/klasör adları, dosya başına bileşen, hook, import, yorum, parametre, sayı, ad düzeni, boş test, migration, tekrar eden sorgu ve sabit, yerel derleme klasörü',
  run: async (app, root) => {
    const [files, ignored, inventory] = await Promise.all([sourceFiles(app), userIgnoredFiles(app), projectFiles(app)]);
    const notes = ignored.length > 0 ? [{ file: PROJECT_CONFIG_FILE, text: `ignore ile dışlanan dosya: ${ignored.length}` }] : [];
    const astroFiles = inventory.filter((path) => ASTRO_FILE.test(path));
    // Comments are read in every JS and TS file of the app, config files and scripts outside the source folders and hand-written declarations included, and suppression in every formatted file.
    const outside = await Promise.all(inventory.filter((path) => SOURCE_FILE.test(path) && !files.includes(path)).map((path) => parseSource(app, path)));
    const everywhere = [
      ...outside.flatMap(commentFindings),
      ...(await declarationCommentFindings(app, inventory)),
      ...(await formatSuppressionFindings(app, inventory)),
    ];
    // An app whose every source is ignored, or that has none, would pass every step without being checked at all.
    if (files.length === 0 && astroFiles.length === 0)
      return { findings: [{ file: '', text: `denetlenen kaynak dosya yok (${app.sourceDirs.join(', ') || NO_SOURCE_DIRS})` }, ...everywhere], notes };
    const sources = await Promise.all(files.map((path) => parseSource(app, path)));
    // A package interface may fix a method's parameters; only the app's own type checker can prove it.
    const contracts = await contractExemptions(app, root, sources);
    // A translator type may be declared in one file and used in another, so the whole app is read first.
    const facts = {
      translators: translatorTypes(sources, app.aliases),
      router: await detectRouter(app.dir, app.dependencies),
      resolve: moduleResolver(app.dir),
      contracts: contracts.starts,
    };
    const index = codeIndex(sources, app.aliases, facts.resolve);
    const astro = await Promise.all(astroFiles.map((path) => readAstro(app.dir, path)));
    return {
      findings: [
        ...sources.flatMap((source) => sourceFindings(app, source, facts)),
        ...astro.flatMap((source) => astroFindings(source, app.aliases, facts.resolve)),
        ...everywhere,
        ...migrationAppFindings(app, inventory),
        ...nativeFolderFindings(app, inventory, await nativeEntries(app.dir)),
        ...(await jsonFileFindings(app.dir, inventory)),
        ...duplicateQueryFindings(app, sources, facts.resolve),
        ...sharedConstantFindings(index),
        ...migrationCodeFindings(index),
      ],
      notes: [...notes, ...contracts.notes],
    };
  },
};
