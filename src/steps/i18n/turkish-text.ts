import type { ParsedSource } from '#src/source/parse-source';
import { TEST_CODE_FILE } from '#src/source/test-files';
import { field, isNode, nameOf, walk, type AstNode } from '#src/source/walk';
import type { Finding } from '#src/types';

// Letters only Turkish writes; a text holding one, longer than a single character, is Turkish shown to someone.
const TURKISH_LETTER = /[çğıöşüÇĞİÖŞÜ]/;
const MIN_LENGTH = 2;
// Long texts are cut in the finding, so a report line stays readable.
const SHOWN_LENGTH = 40;
const MESSAGE = 'kullanıcıya görünen Türkçe metin çeviri dosyasında olmalı (görünmüyorsa İngilizce yaz)';
// A language picker names each language in itself (`Türkçe`, `Türkmen dili`), the same in every translation, so that name stays in code.
const ENDONYM_LANGUAGES = ['tr', 'az', 'tk'];
// Runtimes ship different ICU data (`Türkmen dili`, `türkmen dili`), so names are compared without case.
const TURKISH = 'tr';
const ENDONYMS = new Map(ENDONYM_LANGUAGES.map((code) => [new Intl.DisplayNames([code], { type: 'language' }).of(code)?.toLocaleLowerCase(TURKISH), code]));
// React decodes character references in JSX, so `&#350;ifre` shows as "Şifre"; the named ones listed are those spelling Turkish letters.
const CHARACTER_REFERENCE = /&(?:#(\d+)|#x([\da-f]+)|(\w+));/gi;
const DECIMAL = 10;
const HEXADECIMAL = 16;
const NAMED_LETTERS: Record<string, string> = {
  ccedil: 'ç',
  Ccedil: 'Ç',
  gbreve: 'ğ',
  Gbreve: 'Ğ',
  imath: 'ı',
  inodot: 'ı',
  Idot: 'İ',
  ouml: 'ö',
  Ouml: 'Ö',
  scedil: 'ş',
  Scedil: 'Ş',
  uuml: 'ü',
  Uuml: 'Ü',
};
const JSX_PARENTS = new Set(['JSXElement', 'JSXFragment', 'JSXAttribute']);
const HOLE = '${…}';
const REQUIRE = 'require';
// The object holding a property sits just above it among the ancestors.
const OBJECT_OF_PROPERTY = -2;
// Strings that name a module, a type or an object key are not shown to anyone.
const HIDDEN_PARENTS = new Set([
  'ImportDeclaration',
  'ExportNamedDeclaration',
  'ExportAllDeclaration',
  'ImportExpression',
  'TSLiteralType',
  'TSExternalModuleReference',
]);

function cookedText(quasi: AstNode): string {
  const value: unknown = field(quasi, 'value');
  const cooked = typeof value === 'object' && value !== null && 'cooked' in value ? value.cooked : null;
  return typeof cooked === 'string' ? cooked : '';
}

function textOf(node: AstNode): string | null {
  if (node.type === 'JSXText') {
    const value = field(node, 'value');
    return typeof value === 'string' ? value.trim() : null;
  }
  // A template is one text with holes, so `Sipariş ${id} ödenemedi` is one finding.
  if (node.type === 'TemplateLiteral') {
    const quasis = field(node, 'quasis');
    return Array.isArray(quasis) ? quasis.filter(isNode).map(cookedText).join(HOLE) : null;
  }
  const value = field(node, 'value');
  return node.type === 'Literal' && typeof value === 'string' ? value : null;
}

function decoded(text: string): string {
  return text.replace(CHARACTER_REFERENCE, (whole, decimal?: string, hex?: string, name?: string) => {
    if (decimal !== undefined) return String.fromCodePoint(Number.parseInt(decimal, DECIMAL));
    if (hex !== undefined) return String.fromCodePoint(Number.parseInt(hex, HEXADECIMAL));
    return (name !== undefined ? NAMED_LETTERS[name] : undefined) ?? whole;
  });
}

// `{ 'ödeme': 1 }` and `labels['ödeme']` name a key, `require('./ödeme')` a module: none is a text.
function isHidden(node: AstNode, parent: AstNode | undefined): boolean {
  if (!parent) return false;
  if (HIDDEN_PARENTS.has(parent.type)) return true;
  if (parent.type === 'MemberExpression') return field(parent, 'property') === node;
  const callee = parent.type === 'CallExpression' ? field(parent, 'callee') : null;
  if (isNode(callee) && nameOf(callee) === REQUIRE) return true;
  return (parent.type === 'Property' || parent.type === 'PropertyDefinition') && field(parent, 'key') === node;
}

function hasCodeValue(object: AstNode | undefined, code: string): boolean {
  const properties = object?.type === 'ObjectExpression' ? field(object, 'properties') : null;
  return (
    Array.isArray(properties) &&
    properties.some((property) => {
      const value = isNode(property) ? field(property, 'value') : null;
      return isNode(value) && field(value, 'value') === code;
    })
  );
}

// A comparison with the language's code: `i18n.language === 'tr'`.
function comparesWith(test: unknown, code: string): boolean {
  if (!isNode(test) || test.type !== 'BinaryExpression') return false;
  return [field(test, 'left'), field(test, 'right')].some((side) => isNode(side) && field(side, 'value') === code);
}

// A language's own name is kept only where it is paired with the language's code: `{ value: 'tr', label: 'Türkçe' }`, `{ tr: 'Türkçe' }`, `language === 'tr' ? 'English' : 'Türkçe'`.
function isLanguageName(text: string, node: AstNode, ancestors: AstNode[]): boolean {
  const code = ENDONYMS.get(text.toLocaleLowerCase(TURKISH));
  const parent = ancestors.at(-1);
  if (code === undefined || !parent) return false;
  if (parent.type === 'ConditionalExpression') return field(parent, 'test') !== node && comparesWith(field(parent, 'test'), code);
  if (parent.type !== 'Property' || field(parent, 'value') !== node) return false;
  return nameOf(field(parent, 'key')) === code || hasCodeValue(ancestors.at(OBJECT_OF_PROPERTY), code);
}

// R3.9: in an app with translation files, Turkish text in its code belongs in them; tests, comments and the files themselves are left out.
export function turkishTextFindings(source: ParsedSource, localesDirs: string[]): Finding[] {
  const isLocale = localesDirs.some((folder) => source.path.startsWith(`${folder}/`));
  if (isLocale || TEST_CODE_FILE.test(source.path)) return [];
  const findings: Finding[] = [];
  walk(source.program, (node, ancestors) => {
    const written = textOf(node);
    const isJsx = node.type === 'JSXText' || JSX_PARENTS.has(ancestors.at(-1)?.type ?? '');
    // Letters may be written decomposed (`s` and a combining cedilla); compared composed, as they are shown.
    const text = written === null ? null : (isJsx ? decoded(written) : written).normalize('NFC');
    if (text === null || text.length < MIN_LENGTH || !TURKISH_LETTER.test(text) || isLanguageName(text, node, ancestors) || isHidden(node, ancestors.at(-1)))
      return;
    findings.push({
      file: source.path,
      ...source.at(node.start),
      text: `${MESSAGE}: ${JSON.stringify(text.length > SHOWN_LENGTH ? `${text.slice(0, SHOWN_LENGTH)}…` : text)}`,
    });
  });
  return findings;
}
