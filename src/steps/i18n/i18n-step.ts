import { parseSource } from '#src/source/parse-source';
import { projectFiles } from '#src/source/project-files';
import { sourceFiles } from '#src/source/source-files';
import type { App, Finding, Step } from '#src/types';
import { appFacts } from './key-sources';
import { collectFieldKeys, collectKeyUsages, emptyUsages, type KeyUsages } from './key-usages';
import { localeKeys } from './locale-keys';

// i18next picks these suffixed keys itself from the count passed with the base key.
const PLURAL_SUFFIX = /_(?:zero|one|two|few|many|other)$/;

function baseKey(key: string): string {
  return key.replace(PLURAL_SUFFIX, '');
}

// The whole app is read first, since a key may sit in a constant another file exports.
async function appUsages(app: App): Promise<KeyUsages> {
  const usages = emptyUsages();
  const sources = await Promise.all((await sourceFiles(app)).map((path) => parseSource(app.dir, path)));
  const facts = appFacts(sources);
  for (const source of sources) {
    const own = facts.get(source.path);
    if (own) collectKeyUsages(source, own, usages);
  }
  if (usages.fields.size > 0) for (const source of sources) collectFieldKeys(source, usages);
  return usages;
}

function parityFindings(byLanguage: Map<string, string[]>): Finding[] {
  const all = new Set([...byLanguage.values()].flat());
  return [...byLanguage.entries()].flatMap(([language, keys]) => {
    const present = new Set(keys);
    return [...all].filter((key) => !present.has(key)).map((key) => ({ file: language, text: `çevirisi eksik: ${key}` }));
  });
}

function keyFindings(keys: Set<string>, usages: KeyUsages): Finding[] {
  const baseKeys = new Set([...keys].map(baseKey));
  const missing = [...usages.used].filter((key) => !baseKeys.has(key)).map((key) => ({ file: '', text: `çeviri dosyasında yok: ${key}` }));
  const isUsed = (key: string): boolean => {
    const base = baseKey(key);
    const isNamed = usages.used.has(key) || usages.used.has(base) || usages.fieldValues.has(key) || usages.fieldValues.has(base);
    return isNamed || [...usages.dynamic].some((prefix) => base.startsWith(prefix));
  };
  const unused = [...keys].filter((key) => !isUsed(key)).map((key) => ({ file: '', text: `kullanılmayan çeviri: ${key}` }));
  return [...missing, ...unused];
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
    return [...problems, ...keyFindings(keys, await appUsages(app)), ...parityFindings(byLanguage)];
  },
};
