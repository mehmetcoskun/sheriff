import { DECLARATION_FILE } from '#src/source/known-names';
import type { ParsedSource } from '#src/source/parse-source';
import { TEST_CODE_FILE } from '#src/source/test-files';
import { field, isNode, nameOf, walk } from '#src/source/walk';
import type { Finding } from '#src/types';

// KK 9: a constant used in more than one file stands in a shared file; the same UPPER_SNAKE name defined in two files is that constant written twice.
const UPPER_SNAKE = /^[A-Z][A-Z\d]*(?:_[A-Z\d]+)*$/;
// A single capital is a type parameter or a one-letter name, not a named constant.
const MIN_NAME_LENGTH = 2;

// Spacing and line breaks are layout; the value is what the code says.
const SPACES = /\s+/g;

type Definition = { file: string; line: number };

// Each UPPER_SNAKE constant of a file by name and written value: `ICON_SIZE = 16` and `ICON_SIZE = 20` are two constants that share a name, not one written twice.
function definitionsIn(source: ParsedSource): Map<string, number> {
  const found = new Map<string, number>();
  walk(source.program, (node) => {
    if (node.type !== 'VariableDeclaration' || field(node, 'kind') !== 'const') return;
    const declarations = field(node, 'declarations');
    for (const declarator of Array.isArray(declarations) ? declarations.filter(isNode) : []) {
      const id = field(declarator, 'id');
      const name = isNode(id) && id.type === 'Identifier' ? nameOf(id) : null;
      const init = field(declarator, 'init');
      if (name === null || name.length < MIN_NAME_LENGTH || !UPPER_SNAKE.test(name) || !isNode(init)) continue;
      const key = `${name} = ${source.text.slice(init.start, init.end).replace(SPACES, ' ')}`;
      if (!found.has(key)) found.set(key, source.at(declarator.start).line);
    }
  });
  return found;
}

// R3.12: every definition after the first, sources before tests and then in path order, of an UPPER_SNAKE constant another file of the app also defines with the same value.
export function sharedConstantFindings(sources: ParsedSource[]): Finding[] {
  const first = new Map<string, Definition>();
  const findings: Finding[] = [];
  // A test repeating a source constant is the copy that should import it, so sources come first.
  const rank = (source: ParsedSource): number => Number(TEST_CODE_FILE.test(source.path));
  const ordered = sources
    .filter((source) => !DECLARATION_FILE.test(source.path))
    .sort((left, right) => rank(left) - rank(right) || left.path.localeCompare(right.path));
  for (const source of ordered) {
    for (const [key, line] of definitionsIn(source)) {
      const earlier = first.get(key);
      const [name = key] = key.split(' = ');
      if (earlier === undefined) first.set(key, { file: source.path, line });
      else
        findings.push({
          file: source.path,
          line,
          text: `aynı sabit iki dosyada: ${name} (önce: ${earlier.file}:${String(earlier.line)}); ortak dosyada durmalı`,
        });
    }
  }
  return findings;
}
