import { Visitor, type CallExpression, type Expression, type Statement } from 'oxc-parser';
import type { ParsedSource } from '#src/source/parse-source';
import { TEST_CODE_FILE } from '#src/source/test-files';
import type { Finding } from '#src/types';

const TEST_FUNCTIONS = new Set(['it', 'test']);
const EMPTY_MATCHER = 'toBeDefined';
const BODY_ARGUMENT = 1;

// `it(...)`, `test(...)` and their modifiers such as `it.only(...)` or `test.concurrent(...)`.
function isTestCall(node: CallExpression): boolean {
  const { callee } = node;
  if (callee.type === 'Identifier') return TEST_FUNCTIONS.has(callee.name);
  return callee.type === 'MemberExpression' && callee.object.type === 'Identifier' && TEST_FUNCTIONS.has(callee.object.name);
}

// `expect(x).toBeDefined()` with nothing in between: the assertion every generated "should be defined" test makes.
function isDefinedCheck(expression: Expression): boolean {
  const call = expression.type === 'AwaitExpression' ? expression.argument : expression;
  if (call.type !== 'CallExpression' || call.callee.type !== 'MemberExpression') return false;
  const { object, property } = call.callee;
  if (property.type !== 'Identifier' || property.name !== EMPTY_MATCHER) return false;
  return object.type === 'CallExpression' && object.callee.type === 'Identifier' && object.callee.name === 'expect';
}

function isOnlyDefinedCheck(statements: Statement[]): boolean {
  const [only] = statements;
  return statements.length === 1 && only?.type === 'ExpressionStatement' && isDefinedCheck(only.expression);
}

function isEmptyTest(node: CallExpression): boolean {
  const body = node.arguments[BODY_ARGUMENT];
  if (body?.type !== 'ArrowFunctionExpression' && body?.type !== 'FunctionExpression') return false;
  const inner = body.body;
  if (!inner) return false;
  // An arrow may return the assertion itself instead of wrapping it in a block.
  return inner.type === 'BlockStatement' ? isOnlyDefinedCheck(inner.body) : isDefinedCheck(inner);
}

// A test that only asks whether something exists checks nothing the type checker does not already know.
export function emptyTestFindings(source: ParsedSource): Finding[] {
  if (!TEST_CODE_FILE.test(source.path)) return [];
  const findings: Finding[] = [];
  new Visitor({
    CallExpression(node) {
      if (!isTestCall(node) || !isEmptyTest(node)) return;
      findings.push({ file: source.path, ...source.at(node.start), text: 'boş test: yalnız toBeDefined() bakıyor; bir davranışı sına ya da testi sil' });
    },
  }).visit(source.program);
  return findings;
}
