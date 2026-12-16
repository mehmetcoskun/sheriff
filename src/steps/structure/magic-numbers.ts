import { Visitor, type Expression, type Statement } from 'oxc-parser';
import type { ParsedSource } from '#src/source/parse-source';
import type { Finding } from '#src/types';

const ALLOWED = new Set([-1, 0, 1, 2]);
const UPPER_SNAKE = /^[A-Z][A-Z0-9_]*$/;
const TEST_FILE = /\.(test|spec|e2e-spec)\.[cm]?[jt]sx?$|(^|\/)__tests__\//;

type Range = { start: number; end: number };

function numberOf(node: Expression): number | null {
  if (node.type === 'Literal' && typeof node.value === 'number') return node.value;
  if (node.type === 'UnaryExpression' && node.operator === '-' && node.argument.type === 'Literal' && typeof node.argument.value === 'number')
    return -node.argument.value;
  return null;
}

// A module-level UPPER_SNAKE constant is the named home the rule asks for, so numbers inside it are its point.
function namedConstantRanges(body: Statement[]): Range[] {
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

// oxlint's no-magic-numbers skips object values and JSX attributes; these are the places a bare number hides most often.
export function magicNumberFindings(source: ParsedSource): Finding[] {
  if (TEST_FILE.test(source.path)) return [];
  const named = namedConstantRanges(source.program.body);
  const findings: Finding[] = [];
  const check = (value: Expression): void => {
    const number = numberOf(value);
    if (number === null || ALLOWED.has(number) || named.some((range) => value.start >= range.start && value.end <= range.end)) return;
    findings.push({ file: source.path, line: source.lineOf(value.start), text: `sihirli sayı ${number}; adı olan bir sabite (UPPER_SNAKE) taşınmalı` });
  };
  new Visitor({
    ObjectExpression(node) {
      for (const property of node.properties) if (property.type === 'Property') check(property.value);
    },
    JSXAttribute(node) {
      if (node.value?.type === 'JSXExpressionContainer' && node.value.expression.type !== 'JSXEmptyExpression') check(node.value.expression);
    },
  }).visit(source.program);
  return findings;
}
