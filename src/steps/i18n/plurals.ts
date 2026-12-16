import type { Finding } from '#src/types';

// i18next picks these suffixed keys itself from the count passed with the base key.
const PLURAL_SUFFIX = /_(?:zero|one|two|few|many|other)$/;
const ONLY_OTHER = 1;

export function baseKey(key: string): string {
  return key.replace(PLURAL_SUFFIX, '');
}

// The forms a language needs, from the platform's own plural rules; a file name that is no language has none to check.
function pluralCategories(language: string): string[] | null {
  if (Intl.PluralRules.supportedLocalesOf(language).length === 0) return null;
  return new Intl.PluralRules(language).resolvedOptions().pluralCategories;
}

// Languages differ in their plural forms, so they are compared by base key: `items_few` in Russian has no English twin.
export function parityFindings(byLanguage: Map<string, string[]>): Finding[] {
  const bases = new Map([...byLanguage].map(([language, keys]) => [language, new Set(keys.map(baseKey))]));
  const all = new Set([...bases.values()].flatMap((keys) => [...keys]));
  return [...bases.entries()].flatMap(([language, present]) =>
    [...all].filter((key) => !present.has(key)).map((key) => ({ file: language, text: `çevirisi eksik: ${key}` })),
  );
}

function absentForms(key: string, keys: Set<string>, categories: string[]): string[] {
  // A language with one form only may keep the plain key; i18next reads it for every count.
  if (categories.length === ONLY_OTHER && keys.has(key)) return [];
  return categories.filter((category) => !keys.has(`${key}_${category}`));
}

// A key called with a count needs every form its language has; a language without the key at all is a parity finding instead.
export function countedFindings(byLanguage: Map<string, string[]>, counted: Set<string>): Finding[] {
  return [...byLanguage.entries()].flatMap(([language, list]) => {
    const categories = pluralCategories(language);
    if (categories === null) return [];
    const keys = new Set(list);
    const bases = new Set(list.map(baseKey));
    return [...counted]
      .filter((key) => bases.has(key))
      .flatMap((key) => {
        const absent = absentForms(key, keys, categories);
        return absent.length === 0 ? [] : [{ file: language, text: `çoğul biçimi eksik: ${key} (${absent.map((category) => `_${category}`).join(', ')})` }];
      });
  });
}
