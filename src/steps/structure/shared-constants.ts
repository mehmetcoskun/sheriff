import { CONST_KIND, DECLARATION_FILE } from '#src/source/known-names';
import { TEST_CODE_FILE } from '#src/source/test-files';
import { field, isNode, nameOf, type AstNode } from '#src/source/walk';
import type { CodeFile, CodeIndex } from '#src/steps/i18n/code-index';
import { children } from '#src/steps/i18n/key-sources';
import type { Finding } from '#src/types';
import { canonicalValue, UNKNOWN } from './canonical-values';
import { writtenDeclarations } from './written-bindings';

// KK 45: a constant used in more than one file stands in a shared file; the same UPPER_SNAKE name with a value proven the same in two files is that constant written twice.
const UPPER_SNAKE = /^[A-Z][A-Z\d]*(?:_[A-Z\d]+)*$/;
// A single capital is a type parameter or a one-letter name, not a named constant.
const MIN_NAME_LENGTH = 2;
type Definition = { file: string; line: number };

// A file meant to hold shared constants: `constants.ts`, `reminders.constants.ts`, `tool-constants.ts`.
const CONSTANTS_FILE = /(^|[/.-])constants?\.[cm]?[jt]sx?$/;

type Found = Definition & { key: string; name: string; isExported: boolean; isShared: boolean };

// Module-level declarations only: a function's own constant is local to it.
function moduleDeclarations(file: CodeFile): { declaration: AstNode; isExported: boolean }[] {
  return children(file.source.program, 'body').flatMap((statement) => {
    const isExported = statement.type === 'ExportNamedDeclaration';
    const declaration = isExported ? field(statement, 'declaration') : statement;
    return isNode(declaration) && declaration.type === 'VariableDeclaration' && field(declaration, 'kind') === CONST_KIND ? [{ declaration, isExported }] : [];
  });
}

function definitionsIn(file: CodeFile, index: CodeIndex): Found[] {
  const found = new Map<string, Found>();
  const written = writtenDeclarations(index);
  const isShared = CONSTANTS_FILE.test(file.source.path);
  for (const { declaration, isExported } of moduleDeclarations(file)) {
    for (const declarator of children(declaration, 'declarations')) {
      const id = field(declarator, 'id');
      const name = isNode(id) && id.type === 'Identifier' ? nameOf(id) : null;
      // R10.0: a constant something changes (`CACHE.set(…)`, `STATE.count += 1`) is a state of its own, not a value two files share.
      if (name === null || name.length < MIN_NAME_LENGTH || !UPPER_SNAKE.test(name) || written.has(declarator)) continue;
      const value = canonicalValue(field(declarator, 'init'), file, index);
      const key = value === UNKNOWN ? null : `${name} = ${value}`;
      if (key !== null && !found.has(key))
        found.set(key, { key, name, file: file.source.path, line: file.source.at(declarator.start).line, isExported, isShared });
    }
  }
  return [...found.values()];
}

// The definition the others copy: one in a constants file, then an exported one, then the first by path.
function bySource(left: Found, right: Found): number {
  return Number(right.isShared) - Number(left.isShared) || Number(right.isExported) - Number(left.isExported) || left.file.localeCompare(right.file);
}

// R3.12/R10.1: every copy of an UPPER_SNAKE constant another source file also defines with a value proven the same, reported at the copy, not at the shared definition; test code writes its expected values on its own and is left out.
export function sharedConstantFindings(index: CodeIndex): Finding[] {
  const groups = new Map<string, Found[]>();
  for (const file of index.files.values()) {
    if (DECLARATION_FILE.test(file.source.path) || TEST_CODE_FILE.test(file.source.path)) continue;
    for (const found of definitionsIn(file, index)) groups.set(found.key, [...(groups.get(found.key) ?? []), found]);
  }
  return [...groups.values()]
    .flatMap((group) => {
      const [source, ...copies] = group.sort(bySource);
      return source ? copies.map((copy) => ({ copy, source })) : [];
    })
    .sort((left, right) => left.copy.file.localeCompare(right.copy.file) || left.copy.line - right.copy.line)
    .map(({ copy, source }) => ({
      file: copy.file,
      line: copy.line,
      text: `aynı sabit iki dosyada: ${copy.name} (asıl: ${source.file}:${String(source.line)}); ortak dosyada durmalı`,
    }));
}
