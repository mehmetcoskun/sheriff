import type { ParsedSource } from '#src/source/parse-source';
import { TEST_CODE_FILE } from '#src/source/test-files';
import { field, isNode, walk, type AstNode } from '#src/source/walk';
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
const ENDONYMS = new Set(ENDONYM_LANGUAGES.map((code) => new Intl.DisplayNames([code], { type: 'language' }).of(code)?.toLocaleLowerCase(TURKISH)));
const HOLE = '${…}';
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

function isHidden(node: AstNode, parent: AstNode | undefined): boolean {
  if (!parent) return false;
  if (HIDDEN_PARENTS.has(parent.type)) return true;
  // `{ 'ödeme': 1 }` names a key, not a text.
  return (parent.type === 'Property' || parent.type === 'PropertyDefinition') && field(parent, 'key') === node;
}

// R3.9: in an app with translation files, Turkish text in its code belongs in them; tests, comments and the files themselves are left out.
export function turkishTextFindings(source: ParsedSource, localesDirs: string[]): Finding[] {
  const isLocale = localesDirs.some((folder) => source.path.startsWith(`${folder}/`));
  if (isLocale || TEST_CODE_FILE.test(source.path)) return [];
  const findings: Finding[] = [];
  walk(source.program, (node, ancestors) => {
    const text = textOf(node);
    if (
      text === null ||
      text.length < MIN_LENGTH ||
      !TURKISH_LETTER.test(text) ||
      ENDONYMS.has(text.toLocaleLowerCase(TURKISH)) ||
      isHidden(node, ancestors.at(-1))
    )
      return;
    findings.push({
      file: source.path,
      ...source.at(node.start),
      text: `${MESSAGE}: ${JSON.stringify(text.length > SHOWN_LENGTH ? `${text.slice(0, SHOWN_LENGTH)}…` : text)}`,
    });
  });
  return findings;
}
