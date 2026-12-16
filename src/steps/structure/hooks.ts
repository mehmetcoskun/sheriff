import { basename, extname } from 'node:path';
import type { Declaration, Statement } from 'oxc-parser';
import type { ParsedSource } from '#src/source/parse-source';
import type { Finding } from '#src/types';
import { exportedComponents, kebab } from './components';

const HOOK_NAME = /^use[A-Z]/;
const HOOK_EXTENSIONS = new Set(['.ts', '.tsx']);

function declaredNames(declaration: Declaration | null): string[] {
  if (!declaration) return [];
  if (declaration.type === 'FunctionDeclaration') return declaration.id ? [declaration.id.name] : [];
  if (declaration.type !== 'VariableDeclaration') return [];
  return declaration.declarations.flatMap((declarator) => (declarator.id.type === 'Identifier' ? [declarator.id.name] : []));
}

// Re-exports with a source belong to the file that declares them, so only the file's own bindings count.
function exportedNames(statement: Statement): string[] {
  if (statement.type === 'ExportNamedDeclaration') {
    if (statement.declaration) return declaredNames(statement.declaration);
    if (statement.source) return [];
    return statement.specifiers.flatMap((specifier) => (specifier.local.type === 'Identifier' ? [specifier.local.name] : []));
  }
  if (statement.type !== 'ExportDefaultDeclaration') return [];
  const { declaration } = statement;
  if (declaration.type === 'FunctionDeclaration') return declaration.id ? [declaration.id.name] : [];
  return declaration.type === 'Identifier' ? [declaration.name] : [];
}

function exportedHooks(source: ParsedSource): string[] {
  const names = source.program.body.flatMap((statement) => exportedNames(statement));
  return [...new Set(names.filter((name) => HOOK_NAME.test(name)))];
}

// One exported hook per file, named after it, so a hook is found by its name alone.
export function hookFindings(source: ParsedSource): Finding[] {
  const hooks = exportedHooks(source);
  if (hooks.length > 1) return [{ file: source.path, text: `bir dosyada birden çok dışa açık hook: ${hooks.join(', ')}` }];
  const [hook] = hooks;
  if (!hook) return [];
  const components = source.path.endsWith('.tsx') ? exportedComponents(source) : [];
  if (components.length > 0) return [{ file: source.path, text: `bileşen ve hook aynı dosyadan dışa açılmaz: ${[...components, hook].join(', ')}` }];
  const extension = extname(source.path);
  const expected = `${kebab(hook)}${HOOK_EXTENSIONS.has(extension) ? extension : '.ts'}`;
  return basename(source.path) === expected ? [] : [{ file: source.path, text: `${hook} hook'u ${expected} dosyasında durmalı` }];
}
