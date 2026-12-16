import type { ParsedSource } from '#src/source/parse-source';
import { TEST_CODE_FILE } from '#src/source/test-files';
import { field, isNode, nameOf, walk, type AstNode } from '#src/source/walk';
import type { Finding } from '#src/types';
import { isLanguageName } from './language-names';

// Letters only Turkish writes; a text holding one, longer than a single character, is Turkish shown to someone.
const TURKISH_LETTER = /[çğıöşüÇĞİÖŞÜ]/;
const MIN_LENGTH = 2;
// Long texts are cut in the finding, so a report line stays readable.
const SHOWN_LENGTH = 40;
const MESSAGE = 'kullanıcıya görünen Türkçe metin çeviri dosyasında olmalı (görünmüyorsa İngilizce yaz)';
// React decodes character references in JSX, so `&#350;ifre` shows as "Şifre"; the named ones listed are those spelling Turkish letters.
const CHARACTER_REFERENCE = /&(?:#(\d+)|#x([\da-f]+)|(\w+));/gi;
const DECIMAL = 10;
const HEXADECIMAL = 16;
// A reference past the last Unicode code point is shown as written.
const LAST_CODE_POINT = 0x10ffff;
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
    const point = decimal === undefined ? Number.parseInt(hex ?? '', HEXADECIMAL) : Number.parseInt(decimal, DECIMAL);
    if (!Number.isNaN(point)) return point <= LAST_CODE_POINT ? String.fromCodePoint(point) : whole;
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
