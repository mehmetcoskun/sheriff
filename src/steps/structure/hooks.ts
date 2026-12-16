import { basename, extname } from 'node:path';
import type { Declaration, ModuleExportName, Statement } from 'oxc-parser';
import { kebab } from '#src/source/kebab';
import type { ParsedSource } from '#src/source/parse-source';
import type { Finding } from '#src/types';
import { exportedComponents, isComponentFile } from './components';

const HOOK_NAME = /^use[A-Z]/;
const HOOK_EXTENSIONS = new Set(['.ts', '.tsx', '.mts', '.cts', '.js', '.jsx', '.mjs', '.cjs']);

function declaredNames(declaration: Declaration | null): string[] {
  if (!declaration) return [];
  if (declaration.type === 'FunctionDeclaration') return declaration.id ? [declaration.id.name] : [];
  if (declaration.type !== 'VariableDeclaration') return [];
  return declaration.declarations.flatMap((declarator) => (declarator.id.type === 'Identifier' ? [declarator.id.name] : []));
}

function importedNames(body: Statement[]): Set<string> {
  return new Set(body.flatMap((statement) => (statement.type === 'ImportDeclaration' ? statement.specifiers.map((specifier) => specifier.local.name) : [])));
}

function exportedName(name: ModuleExportName): string {
  return name.type === 'Literal' ? name.value : name.name;
}

// Re-exports belong to the file that declares them, with or without a source; a local binding counts under the name it is exported as.
function exportedNames(statement: Statement, imported: Set<string>): string[] {
  if (statement.type === 'ExportNamedDeclaration') {
    if (statement.declaration) return declaredNames(statement.declaration);
    if (statement.source) return [];
    return statement.specifiers.flatMap((specifier) =>
      specifier.local.type === 'Identifier' && !imported.has(specifier.local.name) ? [exportedName(specifier.exported)] : [],
    );
  }
  if (statement.type !== 'ExportDefaultDeclaration') return [];
  const { declaration } = statement;
  if (declaration.type === 'FunctionDeclaration') return declaration.id ? [declaration.id.name] : [];
  return declaration.type === 'Identifier' && !imported.has(declaration.name) ? [declaration.name] : [];
}

function exportedHooks(source: ParsedSource): string[] {
  const imported = importedNames(source.program.body);
  const names = source.program.body.flatMap((statement) => exportedNames(statement, imported));
  return [...new Set(names.filter((name) => HOOK_NAME.test(name)))];
}

// One exported hook per file, named after it, so a hook is found by its name alone.
export function hookFindings(source: ParsedSource): Finding[] {
  const hooks = exportedHooks(source);
  if (hooks.length > 1) return [{ file: source.path, text: `bir dosyada birden çok dışa açık hook: ${hooks.join(', ')}` }];
  const [hook] = hooks;
  if (!hook) return [];
  const components = isComponentFile(source.path) ? exportedComponents(source) : [];
  if (components.length > 0) return [{ file: source.path, text: `bileşen ve hook aynı dosyadan dışa açılmaz: ${[...components, hook].join(', ')}` }];
  const extension = extname(source.path);
  const expected = `${kebab(hook)}${HOOK_EXTENSIONS.has(extension) ? extension : '.ts'}`;
  return basename(source.path) === expected ? [] : [{ file: source.path, text: `${hook} hook'u ${expected} dosyasında durmalı` }];
}
