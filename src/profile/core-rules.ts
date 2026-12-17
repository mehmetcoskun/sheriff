import { GLOB } from '#src/source/known-names';
import { ruleName } from '#src/steps/config/rule-policy';
import type { LintException } from '#src/types';

// These carry the "clean code" rules every project shares; no app turns them down, not even for one file.
const CORE_RULES = new Set([
  'typescript/no-explicit-any',
  'typescript/no-non-null-assertion',
  'typescript/consistent-type-assertions',
  'eslint/no-nested-ternary',
  'eslint/max-lines',
  'eslint/max-lines-per-function',
  'eslint/complexity',
  'eslint/max-depth',
  'import/no-cycle',
  'unicorn/filename-case',
  'typescript/ban-ts-comment',
]);
// Sheriff checks these itself with the AST; an oxlint setting would only hide that they moved.
const MANAGED_RULES = new Set(['eslint/max-params', 'eslint/id-length', 'eslint/no-magic-numbers']);

function isCoreRule(rule: string): boolean {
  const name = ruleName(rule);
  return CORE_RULES.has(name) || MANAGED_RULES.has(name);
}

// Why an exception cannot stand: a core rule, or files named by a pattern instead of one by one.
export function exceptionProblems(exception: LintException): string[] {
  const core = isCoreRule(exception.rule) ? [`çekirdek kural istisna olamaz: ${exception.rule}`] : [];
  const patterns = exception.files.filter((file) => GLOB.test(file)).map((file) => `istisna dosyaları tek tek yazılır, desen olamaz: ${file}`);
  return [...core, ...patterns];
}
