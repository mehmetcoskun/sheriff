import type { ParsedSource } from '#src/source/parse-source';
import type { Finding } from '#src/types';

// 2.18: a file the parser had to recover from is not the code its author meant, and every other check reads a guess of it; each error where the parser points.
export function syntaxErrorFindings(source: ParsedSource): Finding[] {
  return source.errors.map((error) => ({ file: source.path, ...source.at(error.offset), text: `sözdizimi hatası: ${error.message}` }));
}
