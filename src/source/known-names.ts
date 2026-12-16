// Names several steps agree on; one definition keeps them from drifting apart.
export const OXLINT_CONFIG = '.oxlintrc.json';
export const SHERIFF_PACKAGE = 'sheriff';
// git separates paths with NUL under -z, since a path may hold any other character.
export const NUL = '\u0000';
// Every manifest group bun records per workspace in bun.lock.
export const DEPENDENCY_GROUPS = ['dependencies', 'devDependencies', 'peerDependencies', 'optionalDependencies'];
// The translation function's name in i18next and in code that follows it.
export const TRANSLATE_FUNCTION = 't';
// Node types of a function with a body of its own.
export const FUNCTIONS = new Set(['FunctionDeclaration', 'FunctionExpression', 'ArrowFunctionExpression']);
export const REACT_PACKAGE = /^(react|preact\/compat)$/;
// A request to a file beside or above, `./x` or `../x`, as opposed to a package or an alias.
export const RELATIVE = /^\.\.?\//;
export const DEFAULT_EXPORT = 'default';
export const DECLARATION_FILE = /\.d\.[cm]?ts$/;
// A module's index stands for its folder: `tr/index.ts` holds the language's keys at the root.
export const INDEX = 'index';
// KK 13/29: names are English; a letter outside ASCII (a Turkish one, or a combining mark that makes one), not an emoji or symbol, gives a name away as written in another language.
export const NON_ASCII_LETTER = /(?=\P{ASCII})[\p{L}\p{M}]/u;
export const REQUIRE = 'require';
// Letters only Turkish writes.
export const TURKISH_LETTER = /[çğıöşüÇĞİÖŞÜ]/;
// The report's project for what belongs to the repository rather than to one app.
export const REPO_PROJECT = 'repo';
// The global `undefined`, a value of its own wherever a name is read.
export const UNDEFINED = 'undefined';
// A `const` alias is followed this many steps back to what it holds; a longer chain is not something anyone writes.
export const MAX_ALIASES = 8;
// Among a node's ancestors: the node holding its parent, as an object holds a property or an opening element an attribute.
export const GRANDPARENT = -2;
