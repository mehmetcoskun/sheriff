import type { Statement } from 'oxc-parser';
import type { ParsedSource } from '#src/source/parse-source';
import { isLocalName } from '#src/source/scopes';
import { TEST_CODE_FILE } from '#src/source/test-files';
import { field, isNode, walk, type AstNode } from '#src/source/walk';
import type { Finding } from '#src/types';

const ALLOWED = new Set([-1, 0, 1, 2]);
const UPPER_SNAKE = /^[A-Z][A-Z0-9_]*$/;
const WRAPPERS = new Set(['ParenthesizedExpression', 'TSAsExpression', 'TSSatisfiesExpression', 'TSNonNullExpression', 'UnaryExpression']);
const RADIX_FUNCTION = 'parseInt';
const NUMBER_GLOBAL = 'Number';
const RADIX_ARGUMENT = 1;

type Range = { start: number; end: number };

// A module-level UPPER_SNAKE constant is the named home the rule asks for, so numbers inside it are its point.
export function namedConstantRanges(body: Statement[]): Range[] {
  return body.flatMap((statement) => {
    const declaration = statement.type === 'ExportNamedDeclaration' ? statement.declaration : statement;
    if (declaration?.type !== 'VariableDeclaration' || declaration.kind !== 'const') return [];
    return declaration.declarations.flatMap((declarator) =>
      declarator.id.type === 'Identifier' && UPPER_SNAKE.test(declarator.id.name) && declarator.init
        ? [{ start: declarator.init.start, end: declarator.init.end }]
        : [],
    );
  });
}

const FUNCTIONS = new Set(['FunctionExpression', 'ArrowFunctionExpression']);

// The constant's own value, as a number or inside a table; a function it holds is code, whose numbers still need names.
export function isInNamedValue(node: AstNode, ancestors: AstNode[], named: Range[]): boolean {
  const range = named.find((candidate) => node.start >= candidate.start && node.end <= candidate.end);
  return range !== undefined && !ancestors.some((ancestor) => FUNCTIONS.has(ancestor.type) && ancestor.start >= range.start);
}

type Signed = { value: number; start: number };

// `-2`, `-(2)` and `-(2 as number)` are all minus two; the sign is read through parentheses and casts, and the finding starts at the minus.
function signedValue(node: AstNode, ancestors: AstNode[]): Signed | null {
  const raw = field(node, 'value');
  if (node.type !== 'Literal' || typeof raw !== 'number') return null;
  let signed = { value: raw, start: node.start };
  for (let index = ancestors.length - 1; index >= 0; index--) {
    const ancestor = ancestors[index];
    if (!ancestor || !WRAPPERS.has(ancestor.type)) break;
    if (ancestor.type === 'UnaryExpression' && field(ancestor, 'operator') === '-') signed = { value: -signed.value, start: ancestor.start };
  }
  return signed;
}

// Only the global `parseInt` and `Number.parseInt` take a radix; a method of another object, or a local of the same name, is just a call.
function isRadixCall(call: AstNode, scopes: AstNode[]): boolean {
  const callee = field(call, 'callee');
  if (!isNode(callee)) return false;
  if (callee.type === 'Identifier') return field(callee, 'name') === RADIX_FUNCTION && !isLocalName(RADIX_FUNCTION, scopes);
  if (callee.type !== 'MemberExpression' || field(callee, 'computed') === true) return false;
  const object = field(callee, 'object');
  const property = field(callee, 'property');
  const isNumberGlobal = isNode(object) && field(object, 'name') === NUMBER_GLOBAL && !isLocalName(NUMBER_GLOBAL, scopes);
  return isNumberGlobal && isNode(property) && field(property, 'name') === RADIX_FUNCTION;
}

// The place a number is used, once parentheses, casts and its sign are looked through.
function usage(node: AstNode, ancestors: AstNode[]): { holder: AstNode | undefined; value: AstNode; scopes: AstNode[] } {
  let value = node;
  let index = ancestors.length - 1;
  while (index >= 0 && WRAPPERS.has(ancestors[index]?.type ?? '')) value = ancestors[index--] ?? value;
  return { holder: ancestors[index], value, scopes: ancestors.slice(0, index) };
}

function isExempt(node: AstNode, ancestors: AstNode[]): boolean {
  if (ancestors.some((ancestor) => ancestor.type === 'TSLiteralType' || ancestor.type === 'TSEnumMember')) return true;
  const { holder, value, scopes } = usage(node, ancestors);
  if (!holder) return false;
  if (holder.type === 'VariableDeclarator') return field(holder, 'init') === value;
  if (holder.type === 'PropertyDefinition') return field(holder, 'readonly') === true && field(holder, 'value') === value;
  const args = field(holder, 'arguments');
  return holder.type === 'CallExpression' && isRadixCall(holder, scopes) && Array.isArray(args) && args[RADIX_ARGUMENT] === value;
}

// The number as written (0x1f1e6, 10_000), so the finding can be found by searching the file.
function sourceText(source: ParsedSource, node: AstNode, value: number): string {
  const written = source.text.slice(node.start, node.end);
  return value < 0 ? `-${written}` : written;
}

// The only magic-number check: oxlint's rule cannot leave numbers in object types alone, and skips object values and JSX attributes.
export function magicNumberFindings(source: ParsedSource): Finding[] {
  if (TEST_CODE_FILE.test(source.path)) return [];
  const named = namedConstantRanges(source.program.body);
  const findings: Finding[] = [];
  walk(source.program, (node, ancestors) => {
    const signed = signedValue(node, ancestors);
    if (signed === null || ALLOWED.has(signed.value) || isInNamedValue(node, ancestors, named) || isExempt(node, ancestors)) return;
    findings.push({
      file: source.path,
      ...source.at(signed.start),
      text: `sihirli sayı ${sourceText(source, node, signed.value)}; adı olan bir sabite (UPPER_SNAKE) taşınmalı`,
    });
  });
  return findings;
}
