import { TURKISH_LETTER } from './known-names';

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
    'le la yle yla ler lar dir dır dur dür tir tır tur tür'
  ).split(' '),
);
const APOSTROPHE = /['’]/;

type LanguageScore = { turkish: number; english: number; words: number };

// A full stop or ellipsis ending a sentence belongs to the sentence, not to the word ("Sepet boş.").
const SENTENCE_END = /\.+$/;

function proseWords(text: string): string[] {
  const tokens = (text.replace(QUOTED, ' ').match(TOKEN) ?? []).map((token) => token.replace(SENTENCE_END, ''));
  return tokens.filter((token) => token !== '' && !CODE_LIKE.test(token));
}

function languageScore(text: string): LanguageScore {
  const words = proseWords(text);
  const lower = words.map((word) => word.toLocaleLowerCase('tr'));
  const isTurkishEnding = (word: string): boolean => APOSTROPHE.test(word) && TURKISH_ENDINGS.has(word.split(APOSTROPHE).at(-1) ?? '');
  const turkishWords = lower.filter((word) => TURKISH_WORDS.has(word) || TURKISH_SUFFIX.test(word) || isTurkishEnding(word));
  const turkishLetters = words.filter((word) => TURKISH_LETTER.test(word) && !TURKISH_WORDS.has(word.toLocaleLowerCase('tr')));
  const english = lower.filter((word) => ENGLISH_WORDS.has(word)).length;
  return { turkish: turkishWords.length + turkishLetters.length, english, words: words.length };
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
