import { Visitor, type BindingPattern, type ParamPattern, type PropertyKey } from 'oxc-parser';
import type { ParsedSource } from '#src/source/parse-source';

export type Candidate = { name: string; start: number; end: number };

// A leading underscore marks a private or unused name, not a yes/no question, so `_isOpen` passes and `_active` does not.
const BOOLEAN_NAME = /^_*(is|has|can)[A-Z]|^_*(IS|HAS|CAN)_|^_$/;
const COMPONENT_FILE = /\.[jt]sx$/;
const UNUSED_PARAM = /^_/;
// HTML's own boolean attributes and Radix's asChild: a component prop under these names keeps the platform's name (R4.3).
const PLATFORM_PROPS = new Set([
  'allowFullScreen',
  'async',
  'autoFocus',
  'autoPlay',
  'checked',
  'controls',
  'default',
  'defaultChecked',
  'defer',
  'disabled',
  'formNoValidate',
  'hidden',
  'inert',
  'itemScope',
  'loop',
  'multiple',
  'muted',
  'noModule',
  'noValidate',
  'open',
  'playsInline',
  'readOnly',
  'required',
  'reversed',
  'selected',
  'asChild',
]);

// An identifier's span may take in its type annotation, so the name ends where its text does.
const at = (name: string, node: { start: number }): Candidate => ({ name, start: node.start, end: node.start + name.length });
const quoted = (name: string, node: { start: number; end: number }): Candidate => ({ name, start: node.start, end: node.end });

// A shorthand key in a destructuring keeps the name its source type gave; only a name chosen here counts.
function chosenBindings(pattern: BindingPattern | ParamPattern | null, text: string): Candidate[] {
  if (!pattern) return [];
  // A decorated parameter's span starts at its first decorator; the name comes after the last one.
  if (pattern.type === 'Identifier') return [at(pattern.name, { start: text.indexOf(pattern.name, pattern.decorators?.at(-1)?.end ?? pattern.start) })];
  if (pattern.type === 'AssignmentPattern') return chosenBindings(pattern.left, text);
  if (pattern.type === 'RestElement') return chosenBindings(pattern.argument, text);
  if (pattern.type === 'ArrayPattern') return pattern.elements.flatMap((element) => chosenBindings(element, text));
  if (pattern.type === 'TSParameterProperty') return chosenBindings(pattern.parameter, text);
  if (pattern.type !== 'ObjectPattern') return [];
  return pattern.properties.flatMap((property) => {
    if (property.type === 'RestElement') return chosenBindings(property, text);
    return property.shorthand ? [] : chosenBindings(property.value, text);
  });
}

// `'visible': boolean` names a member as much as `visible: boolean` does.
function keyCandidate(key: PropertyKey, isComputed: boolean): Candidate[] {
  if (isComputed) return [];
  if (key.type === 'Identifier') return [at(key.name, key)];
  return key.type === 'Literal' && typeof key.value === 'string' ? [quoted(key.value, key)] : [];
}

// Every name the code chooses that the type checker may find boolean; names already shaped like a yes/no, or kept from elsewhere, are left out.
export function booleanCandidates(source: ParsedSource, externalNames: Set<string>): Candidate[] {
  const candidates: Candidate[] = [];
  const isComponentFile = COMPONENT_FILE.test(source.path);
  // `_flag` is the unused-parameter convention; only parameters may use it.
  const params = (list: ParamPattern[]): number =>
    candidates.push(...list.flatMap((param) => chosenBindings(param, source.text)).filter((param) => !UNUSED_PARAM.test(param.name)));
  new Visitor({
    VariableDeclarator: (node) => candidates.push(...chosenBindings(node.id, source.text)),
    FunctionDeclaration: (node) => params(node.params),
    FunctionExpression: (node) => params(node.params),
    ArrowFunctionExpression: (node) => params(node.params),
    PropertyDefinition: (node) => candidates.push(...keyCandidate(node.key, node.computed)),
    TSPropertySignature(node) {
      const keys = keyCandidate(node.key, node.computed);
      candidates.push(...(isComponentFile ? keys.filter((key) => !PLATFORM_PROPS.has(key.name)) : keys));
    },
  }).visit(source.program);
  return candidates.filter((candidate) => !BOOLEAN_NAME.test(candidate.name) && !externalNames.has(candidate.name));
}

// Places a name is handed on under the same name: a JSX attribute or an object key, whose receiving property the checker can name.
export function forwardSites(source: ParsedSource, names: Set<string>): Candidate[] {
  const sites: Candidate[] = [];
  new Visitor({
    JSXAttribute(node) {
      if (node.name.type === 'JSXIdentifier' && names.has(node.name.name)) sites.push(at(node.name.name, node.name));
    },
    Property(node) {
      if (!node.computed && node.key.type === 'Identifier' && names.has(node.key.name)) sites.push(at(node.key.name, node.key));
    },
  }).visit(source.program);
  return sites;
}

// Shorthand keys of a destructuring: the checker can tell which declared property each one reads.
export function destructuredKeys(source: ParsedSource): Candidate[] {
  const keys: Candidate[] = [];
  new Visitor({
    ObjectPattern(node) {
      for (const property of node.properties) {
        if (property.type !== 'RestElement' && property.shorthand && property.key.type === 'Identifier') keys.push(at(property.key.name, property.key));
      }
    },
  }).visit(source.program);
  return keys;
}
