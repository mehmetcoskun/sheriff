import { parseSource } from '#src/source/parse-source';
import { projectFiles } from '#src/source/project-files';
import { sourceFiles } from '#src/source/source-files';
import { moduleResolver } from '#src/steps/structure/module-resolver';
import type { App, Finding, Step } from '#src/types';
import { codeIndex } from './code-index';
import { collectKeyUsages, emptyUsages, type KeyUsages } from './key-usages';
import { localeKeys, type KeySite } from './locale-keys';
import { baseKey, countedFindings, parityFindings } from './plurals';
import { turkishTextFindings } from './turkish-text';

// The whole app is read first, since a key may sit in a constant another file exports.
async function appCode(app: App): Promise<{ usages: KeyUsages; turkish: Finding[] }> {
  const usages = emptyUsages();
  const sources = await Promise.all((await sourceFiles(app)).map((path) => parseSource(app.dir, path)));
  const index = codeIndex(sources, app.aliases, moduleResolver(app.dir));
  for (const file of index.files.values()) collectKeyUsages(file, index, usages);
  return { usages, turkish: sources.flatMap((source) => turkishTextFindings(source, app.localesDirs)) };
}

function keyFindings(keys: Set<string>, usages: KeyUsages, sites: Map<string, KeySite>): Finding[] {
  const baseKeys = new Set([...keys].map(baseKey));
  // The full key first: `t('reason_other')` names a key of its own before it is read as a plural form.
  const isPresent = (key: string): boolean => keys.has(key) || baseKeys.has(key);
  const missing = [...usages.used]
    .filter(([key]) => !isPresent(key))
    .map(([key, site]) => ({ file: site.file, line: site.line, text: `çeviri dosyasında yok: ${key}` }));
  const isUsed = (key: string): boolean => {
    const base = baseKey(key);
    return usages.used.has(key) || usages.used.has(base) || [...usages.dynamic.keys()].some((prefix) => base.startsWith(prefix));
  };
  const unused = [...keys].filter((key) => !isUsed(key)).map((key) => ({ file: '', ...sites.get(key), text: `kullanılmayan çeviri: ${key}` }));
  // A key whose source could not be followed is shown at its call, so a check that could not be made is never a silent pass.
  const open = usages.open.map((site) => ({ file: site.file, line: site.line, text: 'çeviri anahtarı statik izlenemiyor' }));
  return [...missing, ...unused, ...open];
}

export const i18nStep: Step = {
  key: 'i18n',
  title: 'Çeviri anahtarları eksiksiz ve kullanılıyor',
  run: async (app) => {
    if (app.localesDirs.length === 0) return { reason: 'locales klasörü yok' };
    const inventory = await projectFiles(app);
    const folders = await Promise.all(app.localesDirs.map((folder) => localeKeys(app.dir, folder, inventory)));
    const byLanguage = new Map<string, string[]>();
    for (const folder of folders) for (const [language, keys] of folder.byLanguage) byLanguage.set(language, [...(byLanguage.get(language) ?? []), ...keys]);
    const keys = new Set([...byLanguage.values()].flat());
    const problems = folders.flatMap((folder) => folder.problems);
    const sites = new Map(folders.flatMap((folder) => [...folder.sites]));
    const { usages, turkish } = await appCode(app);
    return [...problems, ...keyFindings(keys, usages, sites), ...parityFindings(byLanguage), ...countedFindings(byLanguage, usages.counted), ...turkish];
  },
};
