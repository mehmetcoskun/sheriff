import { field, isNode, nameOf, walk, type AstNode } from '#src/source/walk';
import { writtenDeclarations } from '#src/steps/structure/written-bindings';
import { declarationOf, type CodeFile, type CodeIndex } from './code-index';
import { children, elementsOf, entryOf, unwrapped, valuesOf, type Flow } from './key-sources';
import { isTranslateCall, keyPrefix, transPrefix } from './translate-calls';

// Where a key is used: the file and line of the t() call, so a missing key can be found.
type Site = { file: string; line: number };
// How a key is asked for: plainly (the full key is read), with a count (plural forms), with a count and `ordinal: true`, or with options that cannot be followed (either way).
export type KeyMode = 'plain' | 'counted' | 'ordinal' | 'either';
// Keys the code names by how they are asked for, prefixes it builds keys from at run time, and calls whose key could not be traced.
export type KeyUsages = { byMode: Record<KeyMode, Map<string, Site>>; dynamic: Map<string, Site>; open: Site[]; partial: Site[] };

type Keys = { exact: string[]; prefixes: string[]; isOpen: boolean };

const KEY_ATTRIBUTE = 'i18nKey';
const COUNT = 'count';
const ORDINAL = 'ordinal';
const OPTION_BUDGET = 200;
// i18next's own separator between a namespace and its key: `t('cart:title')`.
const NAMESPACE_SEPARATOR = ':';

export function emptyUsages(): KeyUsages {
  return { byMode: { plain: new Map(), counted: new Map(), ordinal: new Map(), either: new Map() }, dynamic: new Map(), open: [], partial: [] };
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

// `isPlain` when one of the objects the options may be leaves the option out, `flag ? { count: 2 } : {}`, or writes a value that is no number there, `count: flag ? 2 : undefined`.
type OptionValues = { values: AstNode[]; isOpen: boolean; isPlain: boolean } | 'unknown';

const WRITTEN_BRANCHES: Record<string, string[]> = { ConditionalExpression: ['consequent', 'alternate'], LogicalExpression: ['right'] };

// A value written as no number where the option stands; one that comes through a variable or a call may be narrowed by a guard (`n === null ? … : t(key, { count: n })`) and is left a number.
function isWrittenPlain(value: unknown): boolean {
  if (!isNode(value)) return false;
  const branches = WRITTEN_BRANCHES[value.type];
  if (branches) return branches.some((key) => isWrittenPlain(field(value, key)));
  if (value.type === 'Identifier') return nameOf(value) === 'undefined';
  if (value.type === 'MemberExpression' || value.type === 'CallExpression') return false;
  return !isNumeric(value);
}

// The entry that wins in one options object, read from its end: an own `count` after every spread, or a spread after it that may override it.
function winner(object: AstNode, name: string): { own: AstNode | null; isSpreadLast: boolean } {
  for (const property of children(object, 'properties').toReversed()) {
    if (property.type === 'SpreadElement') return { own: null, isSpreadLast: true };
    if (nameOf(field(property, 'key')) === name) return { own: property, isSpreadLast: false };
  }
  return { own: null, isSpreadLast: false };
}

// Options something writes to (`Object.assign(opts, …)`, `opts = …`) are not what their declaration says.
function isRewritten(options: AstNode, file: CodeFile, index: CodeIndex): boolean {
  const inner = unwrapped(options);
  const declaration = inner.type === 'Identifier' ? declarationOf({ node: inner, file }, index) : null;
  return declaration !== null && writtenDeclarations(index).has(declaration.node);
}

// What an option may be, followed through constants and spreads, only the winning entry of each object counting: `{ count: undefined, ...{ count: 2 } }` is 2; `unknown` when the options or a spread that may set it cannot be followed.
function optionValues(options: AstNode, name: string, file: CodeFile, index: CodeIndex): OptionValues {
  // Options are mostly literals or a near constant; a search that wanders through a reducer's every path stops and leaves the count possible.
  const flow: Flow = { index, seen: new Set(), budget: { left: OPTION_BUDGET } };
  const holders = valuesOf({ node: options, file }, flow);
  if (isRewritten(options, file, index) || holders.isOpen || holders.found.some((holder) => holder.node.type !== 'ObjectExpression')) return 'unknown';
  const entries = holders.found.map((holder) => ({ entry: entryOf(holder, name, flow), ...winner(holder.node, name) }));
  if (entries.some(({ entry, isSpreadLast }) => isSpreadLast && entry.isOpen)) return 'unknown';
  // An option written out whose value leads nowhere is still there: `count: run.length` cannot be followed, yet it is a count.
  const isLost = ({ entry, own }: (typeof entries)[number]): boolean => entry.found.length === 0 && own !== null;
  const isMissing = ({ entry, own }: (typeof entries)[number]): boolean => entry.found.length === 0 && !entry.isOpen && own === null;
  const isPlainWritten = ({ own }: (typeof entries)[number]): boolean => own !== null && isWrittenPlain(field(own, 'value'));
  return {
    values: entries.flatMap(({ entry }) => entry.found.map((found) => found.node)),
    isOpen: entries.some((item) => item.entry.isOpen || isLost(item)),
    isPlain: entries.some((item) => isMissing(item) || isPlainWritten(item)),
  };
}

// i18next chooses a plural form only for a numeric count; a string, a template, `undefined` or `void 0` is no count.
function isNumeric(value: AstNode): boolean {
  if (value.type === 'TemplateLiteral') return false;
  if (value.type === 'Identifier') return nameOf(value) !== 'undefined';
  if (value.type === 'UnaryExpression') return field(value, 'operator') !== 'void';
  return value.type !== 'Literal' || typeof field(value, 'value') === 'number';
}

// Every way the call may ask: a count left out or written as no number reads the plain key, a numeric one or one that cannot be followed, such as a parameter, the plural forms.
function countModes(counts: Exclude<OptionValues, 'unknown'>): Set<KeyMode> {
  const modes = new Set<KeyMode>();
  if (counts.isOpen || counts.values.some(isNumeric)) modes.add('counted');
  if (counts.isPlain || !modes.has('counted')) modes.add('plain');
  return modes;
}

// i18next picks plural forms only when a count is passed, and ordinal forms when `ordinal: true` comes with it; options that cannot be followed may ask either way.
function modesOf(options: AstNode | undefined, file: CodeFile, index: CodeIndex): KeyMode[] {
  if (!options) return ['plain'];
  const counts = optionValues(options, COUNT, file, index);
  // Options that cannot be followed prove neither way of asking: the plain key or its plural forms will do (R10.0).
  if (counts === 'unknown') return ['either'];
  const modes = countModes(counts);
  const ordinals = optionValues(options, ORDINAL, file, index);
  const isOrdinal = ordinals !== 'unknown' && ordinals.values.some((ordinal) => field(ordinal, 'value') === true);
  if (isOrdinal && modes.delete('counted')) modes.add('ordinal');
  return [...modes];
}

// `<Trans i18nKey="items" count={n} />` asks for the plural forms as t() with a count does.
function transMode(element: AstNode | undefined): KeyMode {
  const attributes = element ? children(element, 'attributes') : [];
  return attributes.some((attribute) => nameOf(field(attribute, 'name')) === COUNT) ? 'counted' : 'plain';
}

function record(keys: Keys, site: Site, usages: KeyUsages, modes: KeyMode[]): void {
  for (const mode of modes) for (const key of keys.exact) if (!usages.byMode[mode].has(key)) usages.byMode[mode].set(key, site);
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
      if (key) record(withPrefix(keysOf(key, file, flow), keyPrefix(node, file, index)), site, usages, modesOf(options, file, index));
    }
    const value = field(node, 'value');
    if (node.type === 'JSXAttribute' && nameOf(field(node, 'name')) === KEY_ATTRIBUTE && isNode(value))
      record(withPrefix(keysOf(value, file, flow), transPrefix(ancestors.at(-1))), site, usages, [transMode(ancestors.at(-1))]);
  });
}
