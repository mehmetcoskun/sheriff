import { parseText } from '#src/source/parse-source';
import { field, isNode, nameOf, type AstNode } from '#src/source/walk';

function properties(node: AstNode): AstNode[] {
  const list = field(node, 'properties');
  return Array.isArray(list) ? list.filter(isNode) : [];
}

// The line of every leaf key of a JSON file, by its dotted path, so an unused key is shown where it is written.
export function jsonLines(text: string): Map<string, number> {
  // The same wrapping the JSONC reader uses: a parenthesized object literal, one character ahead on the first line.
  const source = parseText('messages.ts', `(${text})`);
  const [statement] = source.program.body;
  const found = new Map<string, number>();
  const visit = (node: AstNode, prefix: string): void => {
    for (const property of properties(node)) {
      const key = nameOf(field(property, 'key'));
      const value = field(property, 'value');
      if (key === null || !isNode(value)) continue;
      const path = prefix ? `${prefix}.${key}` : key;
      if (value.type === 'ObjectExpression') visit(value, path);
      else found.set(path, source.lineOf(property.start));
    }
  };
  const wrapped = statement ? field(statement, 'expression') : null;
  const expression = isNode(wrapped) ? field(wrapped, 'expression') : null;
  if (isNode(expression) && expression.type === 'ObjectExpression') visit(expression, '');
  return found;
}
