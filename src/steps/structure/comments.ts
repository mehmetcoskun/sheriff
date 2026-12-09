import type { ParsedSource } from '#src/source/parse-source';
import type { Finding } from '#src/types';
import type { Comment } from 'oxc-parser';

// Function words carry a sentence; names and quoted screen text may be Turkish, the sentence around them must not.
const TURKISH_WORDS = new Set([
  've',
  'bir',
  'bu',
  'için',
  'ile',
  'olan',
  'değil',
  'yok',
  'var',
  'gibi',
  'olarak',
  'ama',
  'çünkü',
  'eğer',
  'sonra',
  'önce',
  'daha',
  'kadar',
  'göre',
  'yani',
  'ki',
  'şu',
  'veya',
]);
const MIN_TURKISH_WORDS = 2;
// A quote opens and closes at a word boundary, so an apostrophe inside "don't" is not a quote.
const QUOTED = /"[^"]*"|`[^`]*`|“[^”]*”|‘[^’]*’|(?<!\p{L})'[^']*'(?!\p{L})/gu;
const WORD = /\p{L}+/gu;

function isTurkish(comment: string): boolean {
  const words = comment.replace(QUOTED, ' ').match(WORD) ?? [];
  return words.filter((word) => TURKISH_WORDS.has(word.toLocaleLowerCase('tr'))).length >= MIN_TURKISH_WORDS;
}

function isMultiLine(comment: Comment): boolean {
  return comment.type === 'Block' && comment.value.includes('\n');
}

export function commentFindings(source: ParsedSource): Finding[] {
  return source.comments.flatMap((comment) => {
    const line = source.lineOf(comment.start);
    if (isMultiLine(comment)) return [{ file: source.path, line, text: 'çok satırlı yorum yerine kısa tek satır yazılmalı' }];
    return isTurkish(comment.value) ? [{ file: source.path, line, text: 'yorum İngilizce olmalı' }] : [];
  });
}
