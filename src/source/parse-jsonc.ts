import { parseSync, type Expression } from 'oxc-parser';

export type JsonValue = string | number | boolean | null | JsonValue[] | { [key: string]: JsonValue };

function propertyName(key: Expression | { type: 'PrivateIdentifier'; name: string }): string {
  if (key.type === 'Identifier') return key.name;
  if (key.type === 'Literal') return String(key.value);
  return '';
}

function toValue(node: Expression | null): JsonValue {
  if (!node) return null;
  if (node.type === 'Literal') return typeof node.value === 'string' || typeof node.value === 'number' || typeof node.value === 'boolean' ? node.value : null;
  if (node.type === 'ArrayExpression') return node.elements.map((element) => (element && element.type !== 'SpreadElement' ? toValue(element) : null));
  if (node.type !== 'ObjectExpression') return null;
  const entries = node.properties.flatMap((property) => (property.type === 'Property' ? [[propertyName(property.key), toValue(property.value)] as const] : []));
  return Object.fromEntries(entries);
}

// tsconfig files allow comments and trailing commas, which a JavaScript object literal also allows.
export function parseJsonc(text: string): JsonValue {
  const { program } = parseSync('config.ts', `(${text})`, { preserveParens: false });
  const [statement] = program.body;
  return statement && statement.type === 'ExpressionStatement' ? toValue(statement.expression) : null;
}

export function isRecord(value: JsonValue | undefined): value is { [key: string]: JsonValue } {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}
