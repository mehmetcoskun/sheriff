import { DECLARATION_FILE } from '#src/source/known-names';
import { TEST_CODE_FILE } from '#src/source/test-files';
import { field, isNode, nameOf, type AstNode } from '#src/source/walk';
import type { CodeFile, CodeIndex } from '#src/steps/i18n/code-index';
import { children } from '#src/steps/i18n/key-sources';
import type { Finding } from '#src/types';
import { canonicalValue, UNKNOWN } from './canonical-values';

// KK 45: a constant used in more than one file stands in a shared file; the same UPPER_SNAKE name with a value proven the same in two files is that constant written twice.
const UPPER_SNAKE = /^[A-Z][A-Z\d]*(?:_[A-Z\d]+)*$/;
// A single capital is a type parameter or a one-letter name, not a named constant.
const MIN_NAME_LENGTH = 2;
type Definition = { file: string; line: number };

// Module-level declarations only: a function's own constant is local to it.
function moduleDeclarations(file: CodeFile): AstNode[] {
  return children(file.source.program, 'body').flatMap((statement) => {
    const declaration = statement.type === 'ExportNamedDeclaration' ? field(statement, 'declaration') : statement;
    return isNode(declaration) && declaration.type === 'VariableDeclaration' && field(declaration, 'kind') === 'const' ? [declaration] : [];
  });
}

function definitionsIn(file: CodeFile, index: CodeIndex): Map<string, number> {
  const found = new Map<string, number>();
  for (const declarator of moduleDeclarations(file).flatMap((declaration) => children(declaration, 'declarations'))) {
    const id = field(declarator, 'id');
    const name = isNode(id) && id.type === 'Identifier' ? nameOf(id) : null;
    if (name === null || name.length < MIN_NAME_LENGTH || !UPPER_SNAKE.test(name)) continue;
    const value = canonicalValue(field(declarator, 'init'), file, index);
    const key = value === UNKNOWN ? null : `${name} = ${value}`;
    if (key !== null && !found.has(key)) found.set(key, file.source.at(declarator.start).line);
  }
  return found;
}

// R3.12/R10.1: every definition after the first, in path order, of an UPPER_SNAKE constant another source file also defines with a value proven the same; test code writes its expected values on its own and is left out.
export function sharedConstantFindings(index: CodeIndex): Finding[] {
  const first = new Map<string, Definition>();
  const findings: Finding[] = [];
  const files = [...index.files.values()]
    .filter(({ source }) => !DECLARATION_FILE.test(source.path) && !TEST_CODE_FILE.test(source.path))
    .sort((left, right) => left.source.path.localeCompare(right.source.path));
  for (const file of files) {
    for (const [key, line] of definitionsIn(file, index)) {
      const earlier = first.get(key);
      const [name = key] = key.split(' = ');
      if (earlier === undefined) first.set(key, { file: file.source.path, line });
      else
        findings.push({
          file: file.source.path,
          line,
          text: `aynı sabit iki dosyada: ${name} (önce: ${earlier.file}:${String(earlier.line)}); ortak dosyada durmalı`,
        });
    }
  }
  return findings;
}
