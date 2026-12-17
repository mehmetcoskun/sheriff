import { TURKISH_LETTER } from './known-names';

// Function words carry a sentence; names and quoted screen text may be Turkish, the sentence around them must not.
const TURKISH_WORDS = new Set(
  (
    'yoktur vardır ' +
    've veya ya ile bir bu şu için değil yok var gibi olarak ama fakat çünkü eğer sonra önce daha kadar göre yani ki da de mi mı mu mü ' +
    'ise hem hiç en çok az artık henüz zaten sadece yalnız bile diye iken üzere rağmen dolayı beri yoksa olursa olan olmayan ne nasıl neden niye tekrar'
  ).split(' '),
);
// Turkish words that are also English, code or a locale code (`var`, `en`, `de`); alone they prove nothing, beside a real sign they count.
const WEAK_WORDS = new Set(['var', 'en', 'de', 'da', 'ne']);
// Unaccented Turkish that is no function word ("en fazla 100 bildirim kabul eder", "en alta inilir"): not enough alone, it turns a weak word into a sign when no English function word is there.
const TURKISH_BODY_WORDS = new Set('fazla kabul eder olur burada orada tek yeni alta'.split(' '));
const TURKISH_BODY_SUFFIX = /\p{L}{2,}(ilir|ılır|ulur|ülür|acak|ecek|meyen|mayan)$/u;
const ENGLISH_WORDS = new Set(
  (
    'the a an and or but of to in on at by for with from into is are was were be been it its this that these those as so if not no ' +
    'than then when while which who what there their they we you can will would should does do has have'
  ).split(' '),
);
// Endings English words do not have: verb moods, infinitives, plural possessives.
const TURKISH_SUFFIX = /\p{L}{2,}(yor|yorsa|mak|mek|maz|mez|ları|leri|arak|erek|abilir|ebilir|malı|meli|irse|ırsa|ursa|ürse|dikten|ması|mesi)$/u;
// A quote opens and closes at a word boundary, so an apostrophe inside "don't" is not a quote.
const QUOTED = /"[^"]*"|`[^`]*`|“[^”]*”|‘[^’]*’|(?<!\p{L})'[^']*'(?!\p{L})/gu;
// An apostrophe between letters joins a suffix to its word: `Tailwind'in` and `Nest's` are one word each, never `in` or `s` on their own.
const TOKEN = /[\p{L}\p{N}_.$]+(?:['’]\p{L}+)*/gu;
// camelCase, dotted paths, snake_case, numbers and ALLCAPS are code, not language.
const CODE_LIKE = /\p{Ll}\p{Lu}|[._$\p{N}]|^\p{Lu}{2,}$/u;
const MIN_TURKISH_SCORE = 2;
// The case and possessive endings Turkish joins to a name with an apostrophe (`API'de`, `Nest'e`, `Tailwind'in`); English endings (`'s`, `'t`, `'re`, `'ll`) are no sign.
const TURKISH_ENDINGS = new Set(
  (
    'de da te ta den dan ten tan deki daki teki taki e a ye ya i ı u ü yi yı yu yü in ın un ün nin nın nun nün ' +
    'le la yle yla ler lar dir dır dur dür tir tır tur tür leri ları lere lara si sı su sü sin sın sun sün sine sına suna süne ' +
    'sini sını sunu sünü sinde sında sunda sünde sinden sından sundan sünden nda nde ndan nden ' +
    'ndaki ndeki ındaki indeki undaki ündeki lerinde larında lerin ların lerine larına lerini larını lerden lardan lerdeki lardaki'
  ).split(' '),
);
const APOSTROPHE = /['’]/;
const VOWEL = /[aeıioöuü]/iu;
// A link or a locale code (`en-US`) is no prose, whatever its letters.
const LINK = /\b(?:https?:\/\/|www\.)\S+/giu;
const LOCALE_CODE = /^\p{Ll}{2}-\p{Lu}{2}$/u;

type LanguageScore = { turkish: number; english: number; words: number };

// A full stop or ellipsis ending a sentence belongs to the sentence, not to the word ("Sepet boş.").
const SENTENCE_END = /\.+$/;

// Turkish joins an ending to a name with an apostrophe, and never a vowel to a vowel there (`API'ye`, not `Hawai'i`); a camelCase name (`TypeScript'in`, `iOS'ta`) is still a name.
function isTurkishEnding(word: string): boolean {
  if (!APOSTROPHE.test(word)) return false;
  const stem = word.split(APOSTROPHE)[0] ?? '';
  const ending = word.split(APOSTROPHE).at(-1) ?? '';
  // An all-caps name is read letter by letter (`UI'ı`, `AI'a`), so a vowel ending after it is still Turkish.
  const isAcronym = /^\p{Lu}+$/u.test(stem);
  const isVowelJoin = !isAcronym && VOWEL.test(stem.at(-1) ?? '') && VOWEL.test(ending.at(0) ?? '');
  return TURKISH_ENDINGS.has(ending.toLocaleLowerCase('tr')) && !isVowelJoin;
}

function proseWords(text: string): string[] {
  const tokens = (text.replace(LINK, ' ').replace(QUOTED, ' ').match(TOKEN) ?? []).map((token) => token.replace(SENTENCE_END, ''));
  return tokens.filter((token) => token !== '' && !LOCALE_CODE.test(token) && (!CODE_LIKE.test(token.split(APOSTROPHE)[0] ?? '') || isTurkishEnding(token)));
}

function languageScore(text: string): LanguageScore {
  const words = proseWords(text);
  const lower = words.map((word) => word.toLocaleLowerCase('tr'));
  const strongWords = lower.filter(
    (word, index) => !WEAK_WORDS.has(word) && (TURKISH_WORDS.has(word) || TURKISH_SUFFIX.test(word) || isTurkishEnding(words[index] ?? word)),
  );
  const turkishLetters = words.filter((word) => TURKISH_LETTER.test(word) && !TURKISH_WORDS.has(word.toLocaleLowerCase('tr')));
  const strong = strongWords.length + turkishLetters.length;
  const weak = lower.filter((word) => WEAK_WORDS.has(word)).length;
  const english = lower.filter((word) => ENGLISH_WORDS.has(word)).length;
  const body = lower.filter((word) => TURKISH_BODY_WORDS.has(word) || TURKISH_BODY_SUFFIX.test(word)).length;
  const isPlainTurkish = weak > 0 && body > 0 && english === 0;
  const signed = strong > 0 ? strong + weak : 0;
  return { turkish: signed || (isPlainTurkish ? weak + body : 0), english, words: words.length };
}

// Turkish when it outweighs English, or when it has a Turkish sign and no English function word at all.
export function isTurkishProse(text: string): boolean {
  const score = languageScore(text);
  // English prose of any length leans on function words; with none of them, a single Turkish sign ("Sepet boş", "Firmadan çıkmış olanlar yoktur") decides.
  if (score.english === 0) return score.turkish > 0;
  return score.turkish >= MIN_TURKISH_SCORE && score.turkish > score.english;
}

// Plainly English: at least two English function words and no Turkish sign at all.
export function isEnglishProse(text: string): boolean {
  const score = languageScore(text);
  return score.english >= MIN_TURKISH_SCORE && score.turkish === 0;
}
