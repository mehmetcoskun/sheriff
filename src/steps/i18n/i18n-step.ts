import { parseSource, sourceModeOf } from '#src/source/parse-source';
import { projectFiles } from '#src/source/project-files';
import { sourceFiles } from '#src/source/source-files';
import { moduleResolver } from '#src/steps/structure/module-resolver';
import type { App, Finding, Step } from '#src/types';
import { codeIndex } from './code-index';
import { collectKeyUsages, emptyUsages, type KeyMode, type KeyUsages } from './key-usages';
import { localeKeys, type KeySite, type LanguageKeys, type LocaleKeys } from './locale-keys';
import { baseKey, countedFindings, parityFindings } from './plurals';
import { turkishTextFindings } from './turkish-text';

// The whole app is read first, since a key may sit in a constant another file exports.
async function appCode(app: App): Promise<{ usages: KeyUsages; turkish: Finding[] }> {
  const usages = emptyUsages();
  const sources = await Promise.all((await sourceFiles(app)).map((path) => parseSource(app, path)));
  const index = codeIndex(sources, app.aliases, moduleResolver(app.dir));
  for (const file of index.files.values()) collectKeyUsages(file, index, usages);
  return { usages, turkish: sources.flatMap((source) => turkishTextFindings(source, app.localesDirs)) };
}

// The keys a mode of asking reads: a plain call the full key, a counted one the key or its plural forms.
function isPresent(key: string, mode: KeyMode, keys: Set<string>, bases: Set<string>): boolean {
  return keys.has(key) || (mode !== 'plain' && bases.has(key));
}

const MODES: KeyMode[] = ['plain', 'counted', 'ordinal', 'either'];

// Each language answers for itself: i18next falls back to another language for a key the current one lacks, so English `items_one` beside Turkish `items` shows Turkish to an English reader of `t('items')`. A language without the key at all is a parity finding.
function languageFindings(languages: Map<string, LanguageKeys>, usages: KeyUsages, everywhere: (key: string, mode: KeyMode) => boolean): Finding[] {
  return [...languages].flatMap(([language, { keys }]) => {
    const own = new Set(keys.keys());
    const bases = new Set([...own].map(baseKey));
    return MODES.flatMap((mode) =>
      [...usages.byMode[mode]]
        .filter(([key]) => everywhere(key, mode) && bases.has(baseKey(key)) && !isPresent(key, mode, own, bases))
        .map(([key, site]) => ({ ...site, text: `${language} çevirisinde yok: ${key} (sayısız çağrı düz anahtarı okur)` })),
    );
  });
}

type Checked = { findings: Finding[]; notes: Finding[] };

function keyFindings(languages: Map<string, LanguageKeys>, usages: KeyUsages, sites: Map<string, KeySite>): Checked {
  const keys = new Set(sites.keys());
  const bases = new Set([...keys].map(baseKey));
  const everywhere = (key: string, mode: KeyMode): boolean => isPresent(key, mode, keys, bases);
  // Without a count i18next reads the full key only: `t('items')` beside `items_one` and `items_other` shows the key itself.
  const missing = MODES.flatMap((mode) =>
    [...usages.byMode[mode]].filter(([key]) => !everywhere(key, mode)).map(([key, site]) => ({ ...site, text: `çeviri dosyasında yok: ${key}` })),
  );
  const named = new Set(MODES.flatMap((mode) => [...usages.byMode[mode].keys()]));
  const isUsed = (key: string): boolean => {
    const base = baseKey(key);
    return named.has(key) || named.has(base) || [...usages.dynamic.keys()].some((prefix) => base.startsWith(prefix));
  };
  const unused = [...keys].filter((key) => !isUsed(key)).map((key) => ({ file: '', ...sites.get(key), text: `kullanılmayan çeviri: ${key}` }));
  // R11.3: a call that could not be followed proves no key wrong; it is a note at the call, so the check that could not be made is never a silent pass.
  const open = usages.open.map((site) => ({ ...site, text: 'çeviri anahtarı statik izlenemiyor; denetlenemedi' }));
  const partial = usages.partial.map((site) => ({ ...site, text: 'çeviri anahtarının bir kolu statik izlenemiyor; o kol denetlenemedi' }));
  const findings = [...missing, ...languageFindings(languages, usages, everywhere)];
  if (open.length + partial.length === 0) return { findings: [...findings, ...unused], notes: [] };
  // Such a call may read any key, so no key can be shown unused while it stands.
  const unproven =
    unused.length > 0 ? [{ file: '', text: `${String(unused.length)} anahtarın kullanılmadığı kanıtlanamadı: statik izlenemeyen çeviri çağrısı var` }] : [];
  return { findings, notes: [...open, ...partial, ...unproven] };
}

function mergedLanguages(folders: LocaleKeys[]): Map<string, LanguageKeys> {
  const languages = new Map<string, LanguageKeys>();
  for (const folder of folders)
    for (const [language, { keys }] of folder.languages) languages.set(language, { keys: new Map([...(languages.get(language)?.keys ?? []), ...keys]) });
  return languages;
}

export const i18nStep: Step = {
  key: 'i18n',
  title: 'Çeviri anahtarları eksiksiz ve kullanılıyor',
  run: async (app) => {
    if (app.localesDirs.length === 0) return { reason: 'locales klasörü yok' };
    const inventory = await projectFiles(app);
    const folders = await Promise.all(app.localesDirs.map((folder) => localeKeys(app.dir, folder, inventory, sourceModeOf(app))));
    const languages = mergedLanguages(folders);
    const sites = new Map([...languages.values()].reverse().flatMap(({ keys }) => [...keys]));
    const problems = folders.flatMap((folder) => folder.problems);
    const { usages, turkish } = await appCode(app);
    const keys = keyFindings(languages, usages, sites);
    const findings = [...problems, ...keys.findings, ...parityFindings(languages), ...countedFindings(languages, usages), ...turkish];
    return keys.notes.length > 0 ? { findings, notes: keys.notes } : findings;
  },
};
