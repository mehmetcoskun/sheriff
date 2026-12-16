import type { AssignmentTarget, ExportDefaultDeclarationKind, Expression, ObjectExpression, Program, PropertyKey } from 'oxc-parser';
import { parseText } from '#src/source/parse-source';

export const JEST_EXPO = 'jest-expo';
const EXPORT_OBJECT = 'module';
const EXPORT_PROPERTY = 'exports';
const PRESET_KEY = 'preset';

function propertyKey(key: PropertyKey): string | null {
  if (key.type === 'Identifier') return key.name;
  return key.type === 'Literal' && typeof key.value === 'string' ? key.value : null;
}

// `{ … } satisfies Config` and `({ … })` are the same object.
function unwrapped(expression: Expression): Expression {
  if (expression.type === 'TSSatisfiesExpression' || expression.type === 'TSAsExpression' || expression.type === 'ParenthesizedExpression')
    return unwrapped(expression.expression);
  return expression;
}

function topLevelValue(program: Program, name: string): Expression | null {
  for (const statement of program.body) {
    if (statement.type !== 'VariableDeclaration') continue;
    const declarator = statement.declarations.find((candidate) => candidate.id.type === 'Identifier' && candidate.id.name === name);
    if (declarator?.init) return declarator.init;
  }
  return null;
}

function isModuleExports(expression: AssignmentTarget): boolean {
  if (expression.type !== 'MemberExpression' || expression.object.type !== 'Identifier' || expression.property.type !== 'Identifier') return false;
  return expression.object.name === EXPORT_OBJECT && expression.property.name === EXPORT_PROPERTY;
}

// A default export is a value unless it declares a function, class or interface.
function isExpression(node: ExportDefaultDeclarationKind): node is Expression {
  return !node.type.endsWith('Declaration');
}

function exportedExpression(program: Program): Expression | null {
  for (const statement of program.body) {
    if (statement.type === 'ExportDefaultDeclaration' && isExpression(statement.declaration)) return statement.declaration;
    if (statement.type === 'ExpressionStatement' && statement.expression.type === 'AssignmentExpression' && isModuleExports(statement.expression.left))
      return statement.expression.right;
  }
  return null;
}

// Only the exported config counts; a preset in a comment or in some other object does not reach jest.
function exportedConfig(program: Program): ObjectExpression | null {
  const exported = exportedExpression(program);
  if (!exported) return null;
  const value = unwrapped(exported);
  const resolved = value.type === 'Identifier' ? topLevelValue(program, value.name) : value;
  const config = resolved ? unwrapped(resolved) : null;
  return config?.type === 'ObjectExpression' ? config : null;
}

// The last preset key wins, and a spread after it may bring its own preset, so only a jest-expo preset with nothing after it that could override it counts.
export function setsJestExpoPreset(path: string, text: string): boolean {
  const config = exportedConfig(parseText(path, text).program);
  const deciding = (config?.properties ?? []).findLast((property) => property.type === 'SpreadElement' || propertyKey(property.key) === PRESET_KEY);
  return deciding?.type === 'Property' && deciding.value.type === 'Literal' && deciding.value.value === JEST_EXPO;
}
