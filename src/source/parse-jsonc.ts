import { parseSync, type Expression } from 'oxc-parser';

export type JsonValue = string | number | boolean | null | JsonValue[] | { [key: string]: JsonValue };

function propertyName(key: Expression | { type: 'PrivateIdentifier'; name: string }): string {
  if (key.type === 'Identifier') return key.name;
  if (key.type === 'Literal') return String(key.value);
  return '';
}

// `-1` is a unary minus on `1` to the parser; JSON reads it as one number.
function signed(node: Expression): JsonValue {
  if (node.type !== 'UnaryExpression' || (node.operator !== '-' && node.operator !== '+')) return null;
  const argument = node.argument;
  const value = argument.type === 'Literal' && typeof argument.value === 'number' ? argument.value : null;
  if (value === null) return null;
  return node.operator === '-' ? -value : value;
}

function toValue(node: Expression | null): JsonValue {
  if (!node) return null;
  if (node.type === 'UnaryExpression') return signed(node);
  if (node.type === 'Literal') return typeof node.value === 'string' || typeof node.value === 'number' || typeof node.value === 'boolean' ? node.value : null;
  if (node.type === 'ArrayExpression') return node.elements.map((element) => (element && element.type !== 'SpreadElement' ? toValue(element) : null));
  if (node.type !== 'ObjectExpression') return null;
  const entries = node.properties.flatMap((property) => (property.type === 'Property' ? [[propertyName(property.key), toValue(property.value)] as const] : []));
  return Object.fromEntries(entries);
}

export type ParsedJson = { value: JsonValue; error: string | null; offset: number };

// tsconfig files allow comments and trailing commas, which a JavaScript object literal also allows.
export function parseJsoncChecked(text: string): ParsedJson {
  const { program, errors } = parseSync('config.ts', `(${text})`, { preserveParens: false });
  const [statement] = program.body;
  const value = statement && statement.type === 'ExpressionStatement' ? toValue(statement.expression) : null;
  const [first] = errors;
  // The text is read inside `( … )`, so the parser's offsets are one past the file's.
  return { value, error: first?.message ?? null, offset: Math.max(0, (first?.labels[0]?.start ?? 1) - 1) };
}

export function parseJsonc(text: string): JsonValue {
  return parseJsoncChecked(text).value;
}

export function isRecord(value: JsonValue | undefined): value is { [key: string]: JsonValue } {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}
