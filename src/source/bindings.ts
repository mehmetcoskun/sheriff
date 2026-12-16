import type { BindingPattern, ParamPattern } from 'oxc-parser';

export type Binding = { name: string; start: number };

// Every name a declaration pattern binds, through defaults, rests and nested destructuring.
export function patternBindings(pattern: BindingPattern | ParamPattern | null): Binding[] {
  if (!pattern) return [];
  if (pattern.type === 'Identifier') return [{ name: pattern.name, start: pattern.start }];
  if (pattern.type === 'AssignmentPattern') return patternBindings(pattern.left);
  if (pattern.type === 'RestElement') return patternBindings(pattern.argument);
  if (pattern.type === 'ArrayPattern') return pattern.elements.flatMap((element) => patternBindings(element));
  if (pattern.type === 'ObjectPattern')
    return pattern.properties.flatMap((property) => patternBindings(property.type === 'RestElement' ? property : property.value));
  if (pattern.type === 'TSParameterProperty') return patternBindings(pattern.parameter);
  return [];
}
