import { TRANSLATE_FUNCTION } from '#src/source/known-names';
import { field, isNode, nameOf, type AstNode } from '#src/source/walk';
import { declarationOf, type CodeFile, type CodeIndex } from './code-index';
import { children, unwrapped } from './key-sources';

const HOOK = 'useTranslation';
const KEY_PREFIX = 'keyPrefix';
const NAMESPACE = 'ns';

export function optionValue(options: AstNode | undefined, name: string): AstNode | null {
  const object = options ? unwrapped(options) : null;
  if (object?.type !== 'ObjectExpression') return null;
  const entry = children(object, 'properties').find((property) => nameOf(field(property, 'key')) === name);
  const value = entry ? field(entry, 'value') : null;
  return isNode(value) ? value : null;
}

// A string, or the first of a list of namespaces, as i18next takes the first as the default.
function literalText(node: AstNode | null | undefined): string | null {
  const inner = node ? unwrapped(node) : null;
  const first = inner?.type === 'ArrayExpression' ? children(inner, 'elements')[0] : inner;
  const value = first ? field(first, 'value') : null;
  return typeof value === 'string' ? value : null;
}

function calleeName(node: AstNode): string | null {
  const callee = field(node, 'callee');
  if (!isNode(callee)) return null;
  return callee.type === 'MemberExpression' ? nameOf(field(callee, 'property')) : nameOf(callee);
}

// The declarator a callee name is bound by, with the key it takes from the object (`{ t: tr }` → `t`), or the whole value.
function bindingOfCallee(call: AstNode, file: CodeFile, index: CodeIndex): { init: AstNode; key: string | null } | null {
  const callee = field(call, 'callee');
  const declaration = isNode(callee) && callee.type === 'Identifier' ? declarationOf({ node: callee, file }, index) : null;
  const id = declaration?.node.type === 'VariableDeclarator' ? field(declaration.node, 'id') : null;
  const init = declaration?.node.type === 'VariableDeclarator' ? field(declaration.node, 'init') : null;
  if (!isNode(id) || !isNode(init) || !isNode(callee)) return null;
  if (id.type === 'Identifier') return { init: unwrapped(init), key: null };
  const entry = children(id, 'properties').find((property) => nameOf(field(property, 'value')) === nameOf(callee));
  return entry ? { init: unwrapped(init), key: nameOf(field(entry, 'key')) } : null;
}

// `t(…)`, `i18n.t(…)`, or a name bound to t: `const { t: tr } = useTranslation()`, `const tr = i18n.t`.
export function isTranslateCall(node: AstNode, file: CodeFile, index: CodeIndex): boolean {
  if (node.type !== 'CallExpression') return false;
  if (calleeName(node) === TRANSLATE_FUNCTION) return true;
  const binding = bindingOfCallee(node, file, index);
  if (!binding) return false;
  if (binding.key === TRANSLATE_FUNCTION) return true;
  const isMember = binding.init.type === 'MemberExpression' && nameOf(field(binding.init, 'property')) === TRANSLATE_FUNCTION;
  return binding.key === null && (isMember || nameOf(binding.init) === TRANSLATE_FUNCTION);
}

// The hook's namespace and keyPrefix, overridden by the call's own `ns`: `useTranslation('cart', { keyPrefix: 'list' })` makes `t('title')` read `cart.list.title`, a namespace being a file of screens.
export function keyPrefix(call: AstNode, file: CodeFile, index: CodeIndex): string {
  const binding = bindingOfCallee(call, file, index);
  const hook = binding?.init.type === 'CallExpression' && calleeName(binding.init) === HOOK ? binding.init : null;
  const [namespace, hookOptions] = hook ? children(hook, 'arguments') : [];
  const [, callOptions] = children(call, 'arguments');
  const own = literalText(optionValue(callOptions, NAMESPACE));
  const parts = [own ?? literalText(namespace), literalText(optionValue(hookOptions, KEY_PREFIX))];
  return parts.flatMap((part) => (part ? [`${part}.`] : [])).join('');
}

// `<Trans ns="cart" i18nKey="title" />` reads `cart.title`.
export function transPrefix(element: AstNode | undefined): string {
  const attribute = (element ? children(element, 'attributes') : []).find((entry) => nameOf(field(entry, 'name')) === NAMESPACE);
  const raw = attribute ? field(attribute, 'value') : null;
  const value = isNode(raw) ? literalText(raw) : null;
  return value ? `${value}.` : '';
}
