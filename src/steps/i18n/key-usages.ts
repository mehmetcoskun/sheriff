import { TRANSLATE_FUNCTION } from '#src/source/known-names';
import { field, isNode, nameOf, walk, type AstNode } from '#src/source/walk';
import { declarationOf, type CodeFile, type CodeIndex } from './code-index';
import { children, elementsOf, unwrapped, valuesOf, type Flow } from './key-sources';

// Where a key is used: the file and line of the t() call, so a missing key can be found.
type Site = { file: string; line: number };
// Keys the code names, prefixes it builds keys from at run time, keys called with a count, and calls whose key could not be traced.
export type KeyUsages = { used: Map<string, Site>; dynamic: Map<string, Site>; counted: Set<string>; open: Site[] };

type Keys = { exact: string[]; prefixes: string[]; isOpen: boolean };

const KEY_ATTRIBUTE = 'i18nKey';
const COUNT = 'count';
const KEY_PREFIX = 'keyPrefix';
const HOOK = 'useTranslation';
// i18next's own separator between a namespace and its key: `t('cart:title')`.
const NAMESPACE_SEPARATOR = ':';

export function emptyUsages(): KeyUsages {
  return { used: new Map(), dynamic: new Map(), counted: new Set(), open: [] };
}

function templateKeys(node: AstNode): Keys {
  const [first] = children(node, 'quasis');
  const value: unknown = first ? field(first, 'value') : null;
  const cooked = typeof value === 'object' && value !== null && 'cooked' in value && typeof value.cooked === 'string' ? value.cooked : '';
  if (children(node, 'expressions').length === 0) return { exact: [cooked], prefixes: [], isOpen: false };
  return { exact: [], prefixes: cooked ? [cooked] : [], isOpen: !cooked };
}

function merged(all: Keys[], isOpen: boolean): Keys {
  return { exact: all.flatMap((keys) => keys.exact), prefixes: all.flatMap((keys) => keys.prefixes), isOpen: isOpen || all.some((keys) => keys.isOpen) };
}

// The strings a key argument can be; i18next also takes a list of keys to try in turn.
function keysOf(node: AstNode, file: CodeFile, flow: Flow): Keys {
  const values = valuesOf({ node, file }, flow);
  const parts = values.found.map((found): Keys => {
    const literal = field(found.node, 'value');
    if (found.node.type === 'Literal') return { exact: typeof literal === 'string' ? [literal] : [], prefixes: [], isOpen: typeof literal !== 'string' };
    if (found.node.type === 'TemplateLiteral') return templateKeys(found.node);
    if (found.node.type !== 'ArrayExpression') return { exact: [], prefixes: [], isOpen: true };
    const elements = elementsOf(found, flow);
    return merged(
      elements.found.map((element) => keysOf(element.node, element.file, flow)),
      elements.isOpen,
    );
  });
  return merged(parts, values.isOpen);
}

function calleeName(node: AstNode): string | null {
  const callee = field(node, 'callee');
  if (!isNode(callee)) return null;
  return callee.type === 'MemberExpression' ? nameOf(field(callee, 'property')) : nameOf(callee);
}

function hasCount(options: AstNode | undefined): boolean {
  const object = options ? unwrapped(options) : null;
  return object?.type === 'ObjectExpression' && children(object, 'properties').some((entry) => nameOf(field(entry, 'key')) === COUNT);
}

function literalText(node: AstNode | undefined): string | null {
  const inner = node ? unwrapped(node) : null;
  const first = inner?.type === 'ArrayExpression' ? children(inner, 'elements')[0] : inner;
  const value = first ? field(first, 'value') : null;
  return typeof value === 'string' ? value : null;
}

// `const { t } = useTranslation('cart', { keyPrefix: 'list' })` makes `t('title')` read `cart.list.title`, a namespace being a file of screens.
function keyPrefix(call: AstNode, file: CodeFile, index: CodeIndex): string {
  const callee = field(call, 'callee');
  const declaration = isNode(callee) && callee.type === 'Identifier' ? declarationOf({ node: callee, file }, index) : null;
  const init = declaration?.node.type === 'VariableDeclarator' ? field(declaration.node, 'init') : null;
  if (!isNode(init) || init.type !== 'CallExpression' || calleeName(init) !== HOOK) return '';
  const [namespace, options] = children(init, 'arguments');
  const entry = options ? children(unwrapped(options), 'properties').find((property) => nameOf(field(property, 'key')) === KEY_PREFIX) : undefined;
  const value = entry ? field(entry, 'value') : null;
  const parts = [literalText(namespace), literalText(isNode(value) ? value : undefined)];
  return parts.flatMap((part) => (part ? [`${part}.`] : [])).join('');
}

function record(keys: Keys, site: Site, usages: KeyUsages, isCounted: boolean): void {
  for (const key of keys.exact) if (!usages.used.has(key)) usages.used.set(key, site);
  for (const prefix of keys.prefixes) if (!usages.dynamic.has(prefix)) usages.dynamic.set(prefix, site);
  if (isCounted) for (const key of keys.exact) usages.counted.add(key);
  // A call with nothing traced to a source is shown, so an unchecked key never passes unseen.
  if (keys.exact.length === 0 && keys.prefixes.length === 0) usages.open.push(site);
}

function prefixed(key: string, prefix: string): string {
  return key.includes(NAMESPACE_SEPARATOR) ? key.replace(NAMESPACE_SEPARATOR, '.') : `${prefix}${key}`;
}

function withPrefix(keys: Keys, prefix: string): Keys {
  return { exact: keys.exact.map((key) => prefixed(key, prefix)), prefixes: keys.prefixes.map((key) => prefixed(key, prefix)), isOpen: keys.isOpen };
}

// Only what reaches t() or an i18nKey counts; a string elsewhere is text, not a key.
export function collectKeyUsages(file: CodeFile, index: CodeIndex, usages: KeyUsages): void {
  walk(file.source.program, (node) => {
    const site = { file: file.source.path, line: file.source.at(node.start).line };
    const flow: Flow = { index, seen: new Set() };
    if (node.type === 'CallExpression' && calleeName(node) === TRANSLATE_FUNCTION) {
      const [key, options] = children(node, 'arguments');
      if (key) record(withPrefix(keysOf(key, file, flow), keyPrefix(node, file, index)), site, usages, hasCount(options));
    }
    const value = field(node, 'value');
    if (node.type === 'JSXAttribute' && nameOf(field(node, 'name')) === KEY_ATTRIBUTE && isNode(value)) record(keysOf(value, file, flow), site, usages, false);
  });
}
