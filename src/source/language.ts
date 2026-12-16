// Function words carry a sentence; names and quoted screen text may be Turkish, the sentence around them must not.
const TURKISH_WORDS = new Set(
  (
    've veya ya ile bir bu şu için değil yok var gibi olarak ama fakat çünkü eğer sonra önce daha kadar göre yani ki da de mi mı mu mü ' +
    'ise hem hiç en çok az artık henüz zaten sadece yalnız bile diye iken üzere rağmen dolayı beri yoksa olursa olan olmayan ne nasıl neden niye tekrar'
  ).split(' '),
);
const ENGLISH_WORDS = new Set(
  (
    'the a an and or but of to in on at by for with from into is are was were be been it its this that these those as so if not no ' +
    'than then when while which who what there their they we you can will would should does do has have'
  ).split(' '),
);
const TURKISH_LETTER = /[çğıöşüÇĞİÖŞÜ]/;
// Endings English words do not have: verb moods, infinitives, plural possessives.
const TURKISH_SUFFIX = /\p{L}{2,}(yor|yorsa|mak|mek|maz|mez|ları|leri|arak|erek|abilir|ebilir|malı|meli|irse|ırsa|ursa|ürse|dikten|ması|mesi)$/u;
// A quote opens and closes at a word boundary, so an apostrophe inside "don't" is not a quote.
const QUOTED = /"[^"]*"|`[^`]*`|“[^”]*”|‘[^’]*’|(?<!\p{L})'[^']*'(?!\p{L})/gu;
const TOKEN = /[\p{L}\p{N}_.$]+/gu;
// camelCase, dotted paths, snake_case, numbers and ALLCAPS are code, not language.
const CODE_LIKE = /\p{Ll}\p{Lu}|[._$\p{N}]|^\p{Lu}{2,}$/u;
const MIN_TURKISH_SCORE = 2;
const SHORT_NOTE_WORDS = 3;

type LanguageScore = { turkish: number; english: number; words: number; hasTurkishWord: boolean };

function proseWords(text: string): string[] {
  const tokens = text.replace(QUOTED, ' ').match(TOKEN) ?? [];
  return tokens.filter((token) => !CODE_LIKE.test(token));
}

function languageScore(text: string): LanguageScore {
  const words = proseWords(text);
  const lower = words.map((word) => word.toLocaleLowerCase('tr'));
  const turkishWords = lower.filter((word) => TURKISH_WORDS.has(word) || TURKISH_SUFFIX.test(word));
  const turkishLetters = words.filter((word) => TURKISH_LETTER.test(word) && !TURKISH_WORDS.has(word.toLocaleLowerCase('tr')));
  const english = lower.filter((word) => ENGLISH_WORDS.has(word)).length;
  return { turkish: turkishWords.length + turkishLetters.length, english, words: words.length, hasTurkishWord: turkishWords.length > 0 };
}

// Turkish when it outweighs English, or a single word that is a Turkish function word or suffixed form.
export function isTurkishProse(text: string): boolean {
  const score = languageScore(text);
  if (score.words === 1) return score.hasTurkishWord;
  // A note of a few words ("Sepet boş") rarely carries two Turkish signs; with no English word beside it, one is enough.
  if (score.words <= SHORT_NOTE_WORDS && score.english === 0) return score.turkish > 0;
  return score.turkish >= MIN_TURKISH_SCORE && score.turkish > score.english;
}

// Plainly English: at least two English function words and no Turkish sign at all.
export function isEnglishProse(text: string): boolean {
  const score = languageScore(text);
  return score.english >= MIN_TURKISH_SCORE && score.turkish === 0;
}
