const ACRONYM_END = /([A-Z]{2,})([A-Z][a-z])/g;
const WORD_START = /([a-z0-9])([A-Z])/g;

// One converter for every name-to-file rule, so `XMLPanel` becomes `xml-panel` while a mixed word such as `OAuth` stays `oauth`.
export function kebab(name: string): string {
  return name.replace(ACRONYM_END, '$1-$2').replace(WORD_START, '$1-$2').toLowerCase();
}
