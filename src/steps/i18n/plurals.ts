import type { Finding } from '#src/types';
import type { KeyMode, KeyUsages } from './key-usages';
import type { LanguageKeys } from './locale-keys';

// i18next picks these suffixed keys itself from the count passed with the base key: `items_one`, `place_ordinal_two`.
const PLURAL_SUFFIX = /_(?:ordinal_)?(?:zero|one|two|few|many|other)$/;
// Languages that do not inflect a noun after a number ("1 kayıt", "2 kayıt"): there the plain key reads right for every count.
const UNINFLECTED = new Set(['tr', 'az', 'hu', 'kk', 'ky', 'uz', 'tk']);
// The ways of asking that need plural forms; options that cannot be followed demand none.
type PluralMode = Exclude<KeyMode, 'plain' | 'either'>;
const SUFFIXES: Record<PluralMode, string> = { counted: '_', ordinal: '_ordinal_' };

export function baseKey(key: string): string {
  return key.replace(PLURAL_SUFFIX, '');
}

// The forms a language needs, from the platform's own plural rules.
function pluralCategories(language: string, mode: PluralMode): string[] {
  return new Intl.PluralRules(language, { type: mode === 'ordinal' ? 'ordinal' : 'cardinal' }).resolvedOptions().pluralCategories;
}

// Languages differ in their plural forms, so they are compared by base key: `items_few` in Russian has no English twin; the finding stands where another language writes the key.
export function parityFindings(languages: Map<string, LanguageKeys>): Finding[] {
  const bases = new Map([...languages].map(([language, { keys }]) => [language, new Set([...keys.keys()].map(baseKey))]));
  const sites = new Map([...languages.values()].flatMap(({ keys }) => [...keys].map(([key, site]) => [baseKey(key), site] as const)));
  const all = new Set([...bases.values()].flatMap((keys) => [...keys]));
  return [...bases.entries()].flatMap(([language, present]) =>
    [...all].filter((key) => !present.has(key)).map((key) => ({ file: '', ...sites.get(key), text: `${language} çevirisi eksik: ${key}` })),
  );
}

// The forms of a key a language lacks: none when it has them all, or when it does not inflect and keeps the plain key with no partial set beside it.
function absentForms(key: string, keys: Map<string, unknown>, language: string, mode: PluralMode): string[] {
  const categories = pluralCategories(language, mode);
  const suffix = SUFFIXES[mode];
  const absent = categories.filter((category) => !keys.has(`${key}${suffix}${category}`));
  const isPlainEnough = UNINFLECTED.has(new Intl.Locale(language).language) && keys.has(key);
  // i18next falls back to the plain key for a missing form, so an uninflected language with it needs nothing more.
  if (isPlainEnough) return [];
  return absent.map((category) => `${suffix}${category}`);
}

// A key called with a count needs every form its language has; a language without the key at all is a parity finding instead. The finding stands at the call.
export function countedFindings(languages: Map<string, LanguageKeys>, usages: KeyUsages): Finding[] {
  const modes: PluralMode[] = ['counted', 'ordinal'];
  return modes.flatMap((mode) =>
    [...usages.byMode[mode]].flatMap(([key, site]) =>
      [...languages].flatMap(([language, { keys }]) => {
        const isWritten = [...keys.keys()].some((written) => written === key || baseKey(written) === key);
        const absent = isWritten ? absentForms(key, keys, language, mode) : [];
        return absent.length === 0 ? [] : [{ ...site, text: `${language} çoğul biçimi eksik: ${key} (${absent.join(', ')})` }];
      }),
    ),
  );
}
