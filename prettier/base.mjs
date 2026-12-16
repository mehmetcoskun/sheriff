import { fileURLToPath } from 'node:url';

// Shared prettier settings; plugins resolve from this package so apps need not install them.
const sortImports = import.meta.resolve('@ianvs/prettier-plugin-sort-imports');

export default {
  singleQuote: true,
  trailingComma: 'all',
  printWidth: 160,
  plugins: [fileURLToPath(sortImports)],
  importOrder: ['<BUILTIN_MODULES>', '<THIRD_PARTY_MODULES>', String.raw`^(@|#[\w-]*)/`, '^[.]'],
  importOrderTypeScriptVersion: '5.0.0',
  importOrderParserPlugins: ['typescript', 'jsx', 'decorators-legacy'],
};
