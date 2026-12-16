// A letter outside ASCII once the text is composed (NFC), or a mark set on a letter that composes with nothing (`n` + U+0308); a variation selector after an emoji is no letter.
const FOREIGN_LETTER = /(?=\P{ASCII})\p{L}|\p{L}\p{M}/u;

export function hasForeignLetter(text: string): boolean {
  return FOREIGN_LETTER.test(text.normalize('NFC'));
}
