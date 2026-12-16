import { field, isNode, nameOf, walk, type AstNode } from '#src/source/walk';
import type { CodeFile, CodeIndex } from './code-index';
import { children, elementsOf, valuesOf, type Flow } from './key-sources';
import { isTranslateCall, keyPrefix, optionValue, transPrefix } from './translate-calls';

// Where a key is used: the file and line of the t() call, so a missing key can be found.
type Site = { file: string; line: number };
// How a key is asked for: plainly (the full key is read), with a count (plural forms), or with a count and `ordinal: true`.
export type KeyMode = 'plain' | 'counted' | 'ordinal';
// Keys the code names by how they are asked for, prefixes it builds keys from at run time, and calls whose key could not be traced.
export type KeyUsages = { byMode: Record<KeyMode, Map<string, Site>>; dynamic: Map<string, Site>; open: Site[]; partial: Site[] };

type Keys = { exact: string[]; prefixes: string[]; isOpen: boolean };

const KEY_ATTRIBUTE = 'i18nKey';
const COUNT = 'count';
const ORDINAL = 'ordinal';
// i18next's own separator between a namespace and its key: `t('cart:title')`.
const NAMESPACE_SEPARATOR = ':';

export function emptyUsages(): KeyUsages {
  return { byMode: { plain: new Map(), counted: new Map(), ordinal: new Map() }, dynamic: new Map(), open: [], partial: [] };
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

// i18next picks plural forms only when a count is passed, and ordinal forms when `ordinal: true` comes with it.
function modeOf(options: AstNode | undefined): KeyMode {
  if (optionValue(options, COUNT) === null) return 'plain';
  const ordinal = optionValue(options, ORDINAL);
  return ordinal !== null && field(ordinal, 'value') === true ? 'ordinal' : 'counted';
}

// `<Trans i18nKey="items" count={n} />` asks for the plural forms as t() with a count does.
function transMode(element: AstNode | undefined): KeyMode {
  const attributes = element ? children(element, 'attributes') : [];
  return attributes.some((attribute) => nameOf(field(attribute, 'name')) === COUNT) ? 'counted' : 'plain';
}

function record(keys: Keys, site: Site, usages: KeyUsages, mode: KeyMode): void {
  const named = usages.byMode[mode];
  for (const key of keys.exact) if (!named.has(key)) named.set(key, site);
  for (const prefix of keys.prefixes) if (!usages.dynamic.has(prefix)) usages.dynamic.set(prefix, site);
  // A call with nothing traced to a source is shown, so an unchecked key never passes unseen.
  const isNothing = keys.exact.length === 0 && keys.prefixes.length === 0;
  if (isNothing) usages.open.push(site);
  // Some branches traced and one not (`t(isOn ? 'items' : value)`): the traced keys count and the call is still shown.
  else if (keys.isOpen) usages.partial.push(site);
}

function prefixed(key: string, prefix: string): string {
  return key.includes(NAMESPACE_SEPARATOR) ? key.replace(NAMESPACE_SEPARATOR, '.') : `${prefix}${key}`;
}

function withPrefix(keys: Keys, prefix: string): Keys {
  return { exact: keys.exact.map((key) => prefixed(key, prefix)), prefixes: keys.prefixes.map((key) => prefixed(key, prefix)), isOpen: keys.isOpen };
}

// Only what reaches t() or an i18nKey counts; a string elsewhere is text, not a key.
export function collectKeyUsages(file: CodeFile, index: CodeIndex, usages: KeyUsages): void {
  walk(file.source.program, (node, ancestors) => {
    const site = { file: file.source.path, line: file.source.at(node.start).line };
    const flow: Flow = { index, seen: new Set() };
    if (isTranslateCall(node, file, index)) {
      const [key, options] = children(node, 'arguments');
      if (key) record(withPrefix(keysOf(key, file, flow), keyPrefix(node, file, index)), site, usages, modeOf(options));
    }
    const value = field(node, 'value');
    if (node.type === 'JSXAttribute' && nameOf(field(node, 'name')) === KEY_ATTRIBUTE && isNode(value))
      record(withPrefix(keysOf(value, file, flow), transPrefix(ancestors.at(-1))), site, usages, transMode(ancestors.at(-1)));
  });
}
