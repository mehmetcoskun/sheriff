import type { ParsedSource } from '#src/source/parse-source';
import { isLocalName, isShadowed } from '#src/source/scopes';
import { TEST_CODE_FILE } from '#src/source/test-files';
import { field, isNode, nameOf, walk, type AstNode, type FieldName } from '#src/source/walk';
import type { Finding } from '#src/types';

const TEST_FUNCTIONS = new Set(['it', 'test']);
// Modifiers that still declare a test: `it.only(...)`, and those called first with a table or condition: `it.each([...])(...)`.
const MODIFIERS = new Set(['only', 'skip', 'concurrent', 'sequential', 'fails', 'failing', 'todo']);
const CALLED_MODIFIERS = new Set(['each', 'for', 'runIf', 'skipIf']);
const EXPECT = 'expect';
const WRAPPED: Record<string, FieldName> = {
  ParenthesizedExpression: 'expression',
  AwaitExpression: 'argument',
  TSAsExpression: 'expression',
  TSSatisfiesExpression: 'expression',
  TSNonNullExpression: 'expression',
};
const FUNCTIONS = new Set(['ArrowFunctionExpression', 'FunctionExpression']);
const EMPTY_MATCHER = 'toBeDefined';

function unwrapped(node: AstNode): AstNode {
  const key = WRAPPED[node.type];
  const inner = key === undefined ? null : field(node, key);
  return isNode(inner) ? unwrapped(inner) : node;
}

// Local names the given exports of a test library arrive under, aliases included.
function importedNames(source: ParsedSource, wanted: Set<string>): Set<string> {
  const names = new Set<string>();
  walk(source.program, (node) => {
    if (node.type !== 'ImportSpecifier') return;
    const imported = nameOf(field(node, 'imported'));
    const local = nameOf(field(node, 'local'));
    if (imported !== null && local !== null && wanted.has(imported)) names.add(local);
  });
  return names;
}

// The `it` / `test` a callee chain starts from, or null when the chain holds anything but test modifiers.
function testRoot(callee: AstNode): AstNode | null {
  const node = unwrapped(callee);
  if (node.type === 'Identifier') return node;
  if (node.type === 'MemberExpression' && field(node, 'computed') !== true) {
    const object = field(node, 'object');
    return MODIFIERS.has(nameOf(field(node, 'property')) ?? '') && isNode(object) ? testRoot(object) : null;
  }
  if (node.type !== 'CallExpression') return null;
  const inner = field(node, 'callee');
  if (!isNode(inner)) return null;
  const member = unwrapped(inner);
  const object = field(member, 'object');
  const isCalledModifier = member.type === 'MemberExpression' && CALLED_MODIFIERS.has(nameOf(field(member, 'property')) ?? '');
  return isCalledModifier && isNode(object) ? testRoot(object) : null;
}

function isTestCall(call: AstNode, ancestors: AstNode[], imported: Set<string>): boolean {
  const callee = field(call, 'callee');
  const root = isNode(callee) ? testRoot(callee) : null;
  const name = root ? nameOf(root) : null;
  if (name === null) return false;
  // An imported name counts unless a nearer scope hides it; a global one unless the file declares its own.
  if (imported.has(name)) return !isShadowed(name, ancestors);
  return TEST_FUNCTIONS.has(name) && !isLocalName(name, ancestors);
}

// `expect(x)` or an imported alias of it; `.resolves` / `.rejects` in between make it a check that a promise settles, which is behaviour (R5.2).
function isExpectCall(value: AstNode, expects: Set<string>): boolean {
  const node = unwrapped(value);
  return node.type === 'CallExpression' && expects.has(nameOf(field(node, 'callee')) ?? '');
}

// `expect(x).toBeDefined()` straight on its subject; `.not` asks something else.
function isDefinedCheck(expression: AstNode, expects: Set<string>): boolean {
  const call = unwrapped(expression);
  const callee = field(call, 'callee');
  if (call.type !== 'CallExpression' || !isNode(callee)) return false;
  const member = unwrapped(callee);
  if (member.type !== 'MemberExpression' || nameOf(field(member, 'property')) !== EMPTY_MATCHER) return false;
  const subject = field(member, 'object');
  return isNode(subject) && isExpectCall(subject, expects);
}

// The one statement of a block body, whether it states the assertion or returns it.
function onlyExpression(body: AstNode): AstNode | null {
  if (body.type !== 'BlockStatement') return body;
  const statements = field(body, 'body');
  const [only] = Array.isArray(statements) ? statements : [];
  if (!Array.isArray(statements) || statements.length !== 1 || !isNode(only)) return null;
  const inner = field(only, only.type === 'ReturnStatement' ? 'argument' : 'expression');
  return isNode(inner) ? inner : null;
}

// The body is the first function after the name, so `test(name, { timeout }, fn)` and `test(name, fn, timeout)` both count.
function isEmptyTest(call: AstNode, expects: Set<string>): boolean {
  const args = field(call, 'arguments');
  const body = Array.isArray(args)
    ? args
        .slice(1)
        .filter(isNode)
        .map(unwrapped)
        .find((arg) => FUNCTIONS.has(arg.type))
    : undefined;
  const inner = body ? field(body, 'body') : null;
  const expression = isNode(inner) ? onlyExpression(inner) : null;
  return expression !== null && isDefinedCheck(expression, expects);
}

// A test that only asks whether something exists checks nothing the type checker does not already know.
export function emptyTestFindings(source: ParsedSource): Finding[] {
  if (!TEST_CODE_FILE.test(source.path)) return [];
  const imported = importedNames(source, TEST_FUNCTIONS);
  const expects = new Set([EXPECT, ...importedNames(source, new Set([EXPECT]))]);
  const findings: Finding[] = [];
  walk(source.program, (node, ancestors) => {
    if (node.type !== 'CallExpression' || !isTestCall(node, ancestors, imported) || !isEmptyTest(node, expects)) return;
    findings.push({ file: source.path, ...source.at(node.start), text: 'boş test: yalnız toBeDefined() bakıyor; bir davranışı sına ya da testi sil' });
  });
  return findings;
}
