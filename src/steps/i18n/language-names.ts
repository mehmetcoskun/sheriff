import { field, isNode, nameOf, type AstNode } from '#src/source/walk';

// A language picker names each language in itself (`Türkçe`, `Türkmen dili`), the same in every translation, so that name stays in code.
const ENDONYM_LANGUAGES = ['tr', 'az', 'tk'];
// Runtimes ship different ICU data (`Türkmen dili`, `türkmen dili`), so names are compared without case.
const TURKISH = 'tr';
const ENDONYMS = new Map(ENDONYM_LANGUAGES.map((code) => [new Intl.DisplayNames([code], { type: 'language' }).of(code)?.toLocaleLowerCase(TURKISH), code]));
// Where a picker keeps a language's code beside its name: `{ value: 'tr', label: 'Türkçe' }`, `<option value="tr">`; `country` or `title` is no language code.
const CODE_NAMES = new Set(['value', 'code', 'locale', 'lang', 'language', 'languageCode', 'lng', 'id', 'key', 'hrefLang']);
const EQUALITY = new Set(['===', '==', '!==', '!=']);
// The object holding a property, and the opening element holding an attribute, sit just above it among the ancestors.
const TWO_UP = -2;

// The language a locale code names, `tr-TR` and `tr` alike; null for what is no locale code.
function languageOf(value: unknown): string | null {
  if (typeof value !== 'string') return null;
  try {
    return new Intl.Locale(value.replace('_', '-')).language;
  } catch {
    return null;
  }
}

function isCodeOf(value: unknown, code: string): boolean {
  return isNode(value) && languageOf(field(value, 'value')) === code;
}

function hasCodeEntry(entries: unknown, code: string, valueKey: string): boolean {
  return (
    Array.isArray(entries) &&
    entries.some(
      (entry: unknown) =>
        isNode(entry) && CODE_NAMES.has(nameOf(field(entry, 'name')) ?? nameOf(field(entry, 'key')) ?? '') && isCodeOf(field(entry, valueKey), code),
    )
  );
}

// A comparison with the language's code: `i18n.language === 'tr'`, never `prefix + 'tr'`.
function comparesWith(test: unknown, code: string): boolean {
  if (!isNode(test) || test.type !== 'BinaryExpression' || !EQUALITY.has(String(field(test, 'operator')))) return false;
  return [field(test, 'left'), field(test, 'right')].some((side) => isCodeOf(side, code));
}

// The element a JSX text or attribute belongs to carries the code: `<option value="tr">Türkçe</option>`, `<Item value="tr-TR" label="Türkçe" />`.
function elementHasCode(node: AstNode, ancestors: AstNode[], code: string): boolean {
  const parent = ancestors.at(-1);
  const isAttributeValue = parent?.type === 'JSXAttribute' && field(parent, 'value') === node;
  const opening = parent?.type === 'JSXElement' ? field(parent, 'openingElement') : ancestors.at(TWO_UP);
  const isPicked = parent?.type === 'JSXElement' || isAttributeValue;
  return isPicked && isNode(opening) && hasCodeEntry(field(opening, 'attributes'), code, 'value');
}

// A language's own name is kept only where it is paired with the language's code: in an object or a picker element beside the code, keyed by it, or chosen by comparing with it.
export function isLanguageName(text: string, node: AstNode, ancestors: AstNode[]): boolean {
  const code = ENDONYMS.get(text.toLocaleLowerCase(TURKISH));
  const parent = ancestors.at(-1);
  if (code === undefined || !parent) return false;
  if (parent.type === 'ConditionalExpression') return field(parent, 'test') !== node && comparesWith(field(parent, 'test'), code);
  if (parent.type !== 'Property' || field(parent, 'value') !== node) return elementHasCode(node, ancestors, code);
  const object = ancestors.at(TWO_UP);
  return nameOf(field(parent, 'key')) === code || (object?.type === 'ObjectExpression' && hasCodeEntry(field(object, 'properties'), code, 'value'));
}
