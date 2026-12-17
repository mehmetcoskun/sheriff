// Names several steps agree on; one definition keeps them from drifting apart.
export const OXLINT_CONFIG = '.oxlintrc.json';
export const SHERIFF_PACKAGE = 'sheriff';
// git separates paths with NUL under -z, since a path may hold any other character.
export const NUL = '\u0000';
// KK 55: tools an app runs while developing are declared here.
export const DEV_GROUP = 'devDependencies';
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
// Files every app or repository is read through.
export const MANIFEST_FILE = 'package.json';
export const BUN_LOCK = 'bun.lock';
// Files oxlint reads: JavaScript, TypeScript and Astro.
export const LINTED_FILE = /\.([cm]?[jt]sx?|astro)$/;
// Files Prettier is never asked to format: lockfiles and declaration files.
export const NOT_FORMATTED = /(^|\/)(bun\.lockb?|package-lock\.json|yarn\.lock|pnpm-lock\.yaml)$|\.d\.ts$/;
// A character that makes a path a glob pattern.
export const GLOB = /[*?[\]{}!]/;
export const TSCONFIG_FILE = 'tsconfig.json';
export const PROJECT_CONFIG_FILE = 'sheriff.json';
export const NODE_MODULES = 'node_modules';
// Commands sheriff runs.
export const GIT = 'git';
export const BUN = 'bun';
export const TSC = 'tsc';
export const TYPESCRIPT_PACKAGE = 'typescript';
export const EXPO_PACKAGE = 'expo';
export const PRETTIER_PACKAGE = 'prettier';
export const OXLINT_BIN = 'bin/oxlint';
export const FORMAT_OPTION = '--format';
export const GRAPHQL_PACKAGE = '@nestjs/graphql';
// A `const` declaration's kind, as oxc writes it.
export const CONST_KIND = 'const';
// Why a step that needs source folders does not apply.
export const NO_SOURCE_DIRS = 'kaynak klasörü yok';
export const ASTRO_PACKAGE = 'astro';
