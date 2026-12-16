import { dirname, join, normalize } from 'node:path';
import { DEFAULT_EXPORT, FUNCTIONS, RELATIVE } from '#src/source/known-names';
import type { ParsedSource } from '#src/source/parse-source';
import { bindingOf } from '#src/source/scopes';
import { field, isNode, nameOf, walk, type AstNode, type FieldName } from '#src/source/walk';
import type { ModuleResolver } from '#src/steps/structure/module-resolver';
import type { Alias } from '#src/types';

// One parsed file with the parent of every node, so a name anywhere can be looked up through its enclosing scopes.
export type CodeFile = { source: ParsedSource; parents: Map<AstNode, AstNode> };
// A node and the file it is written in; `items` when it stands for a list built at run time, such as the result of `map`.
export type Located = { node: AstNode; file: CodeFile; items?: { found: Located[]; isOpen: boolean } };
export type CodeIndex = { files: Map<string, CodeFile>; aliases: Alias[]; resolve: ModuleResolver; callers: Map<AstNode, Located[]> | null };

const DECLARATIONS = new Set(['VariableDeclarator', 'FunctionDeclaration', 'FunctionExpression', 'ArrowFunctionExpression', 'ClassDeclaration', 'CatchClause']);
// A chain of re-exports longer than this is a cycle, not a module graph.
const MAX_HOPS = 32;

function codeFile(source: ParsedSource): CodeFile {
  const parents = new Map<AstNode, AstNode>();
  walk(source.program, (node, ancestors) => {
    const parent = ancestors.at(-1);
    if (parent) parents.set(node, parent);
  });
  return { source, parents };
}

export function codeIndex(sources: ParsedSource[], aliases: Alias[], resolve: ModuleResolver): CodeIndex {
  return { files: new Map(sources.map((source) => [source.path, codeFile(source)])), aliases, resolve, callers: null };
}

function ancestorsOf(at: Located): AstNode[] {
  const chain: AstNode[] = [];
  for (let parent = at.file.parents.get(at.node); parent; parent = at.file.parents.get(parent)) chain.unshift(parent);
  return chain;
}

function requestPath(index: CodeIndex, from: string, request: string): string | null {
  if (RELATIVE.test(request)) return normalize(join(dirname(from), request));
  const alias = index.aliases.find((candidate) => request.startsWith(candidate.prefix));
  return alias ? join(alias.target, request.slice(alias.prefix.length)) : null;
}

function moduleFile(index: CodeIndex, from: string, request: string): CodeFile | null {
  const target = requestPath(index, from, request);
  const path = target === null ? null : index.resolve(target);
  return path === null ? null : (index.files.get(path) ?? null);
}

type Lookup = { name: string; file: CodeFile; index: CodeIndex; hops: number };

function exportedFrom(statement: AstNode, { name, file, index, hops }: Lookup): Located | null {
  const declaration = field(statement, 'declaration');
  if (statement.type === 'ExportDefaultDeclaration') return name === DEFAULT_EXPORT && isNode(declaration) ? { node: declaration, file } : null;
  if (isNode(declaration)) {
    const declarators = declaration.type === 'VariableDeclaration' ? field(declaration, 'declarations') : [declaration];
    const found = Array.isArray(declarators) ? declarators.find((part: unknown) => isNode(part) && nameOf(field(part, 'id')) === name) : null;
    return isNode(found) ? { node: found, file } : null;
  }
  const specifiers = field(statement, 'specifiers');
  const specifier = Array.isArray(specifiers) ? specifiers.find((part: unknown) => isNode(part) && nameOf(field(part, 'exported')) === name) : null;
  const local = isNode(specifier) ? field(specifier, 'local') : null;
  if (!isNode(local)) return null;
  const request = nameOf(field(statement, 'source'));
  if (request === null) return declarationOf({ node: local, file }, index, hops + 1);
  const target = moduleFile(index, file.source.path, request);
  return target ? exported(target, nameOf(local) ?? '', index, hops + 1) : null;
}

// What a module exports under a name: its declaration, followed through `export { a as b }` and re-exports.
function exported(file: CodeFile, name: string, index: CodeIndex, hops: number): Located | null {
  if (hops > MAX_HOPS) return null;
  for (const statement of file.source.program.body) {
    const found = exportedFrom(statement, { name, file, index, hops });
    if (found) return found;
  }
  return null;
}

function importedName(specifier: AstNode): string | null {
  if (specifier.type === 'ImportDefaultSpecifier') return DEFAULT_EXPORT;
  return specifier.type === 'ImportSpecifier' ? nameOf(field(specifier, 'imported')) : null;
}

// The declaration a name refers to where it is written, across imports; null for a global or a module outside the app.
export function declarationOf(at: Located, index: CodeIndex, hops = 0): Located | null {
  const name = nameOf(at.node);
  const binding = name === null || hops > MAX_HOPS ? null : bindingOf(name, ancestorsOf(at));
  if (!binding) return null;
  if (binding.statement.type !== 'ImportDeclaration') return { node: binding.declaration, file: at.file };
  const imported = importedName(binding.declaration);
  const target = imported === null ? null : moduleFile(index, at.file.source.path, nameOf(field(binding.statement, 'source')) ?? '');
  return target && imported !== null ? exported(target, imported, index, hops + 1) : null;
}

// The package export a name is imported from, `libphonenumber-js#getCountries`; null when the name is the app's own or a global.
export function packageImportOf(at: Located, index: CodeIndex): string | null {
  const name = nameOf(at.node);
  const binding = name === null ? null : bindingOf(name, ancestorsOf(at));
  if (!binding || binding.statement.type !== 'ImportDeclaration') return null;
  const source = nameOf(field(binding.statement, 'source')) ?? '';
  const imported = importedName(binding.declaration) ?? name ?? '';
  return moduleFile(index, at.file.source.path, source) ? null : `${source}#${imported}`;
}

export function isDeclaration(node: AstNode): boolean {
  return DECLARATIONS.has(node.type);
}

// The function a declaration names: itself, or the function a `const` holds.
function functionOf(declaration: Located): AstNode | null {
  if (FUNCTIONS.has(declaration.node.type)) return declaration.node;
  const init = declaration.node.type === 'VariableDeclarator' ? field(declaration.node, 'init') : null;
  return isNode(init) && FUNCTIONS.has(init.type) ? init : null;
}

function calleeOf(node: AstNode): AstNode | null {
  const target = field(node, node.type === 'CallExpression' ? 'callee' : 'name');
  const isCall = node.type === 'CallExpression' || node.type === 'JSXOpeningElement';
  return isCall && isNode(target) && (target.type === 'Identifier' || target.type === 'JSXIdentifier') ? target : null;
}

type ParamCall = { fn: AstNode; position: number; call: Located };

// `function run(save) { save('x') }`: a call of a parameter, by the function and position the parameter takes.
function paramCall(callee: AstNode, declaration: Located, call: Located): ParamCall | null {
  if (!FUNCTIONS.has(declaration.node.type)) return null;
  const position = children(declaration.node, 'params').findIndex((param) => nameOf(param) === nameOf(callee));
  return position < 0 ? null : { fn: declaration.node, position, call };
}

function children(node: AstNode, key: FieldName): AstNode[] {
  const value = field(node, key);
  return Array.isArray(value) ? value.filter(isNode) : [];
}

// Every call and JSX element of the app, by the function it reaches; built once, on the first question about a parameter.
export function callersOf(fn: AstNode, index: CodeIndex): Located[] {
  if (index.callers === null) {
    const callers = new Map<AstNode, Located[]>();
    const throughParams: ParamCall[] = [];
    for (const file of index.files.values()) {
      walk(file.source.program, (node) => {
        const callee = calleeOf(node);
        const declaration = callee ? declarationOf({ node: callee, file }, index) : null;
        const viaParam = callee && declaration ? paramCall(callee, declaration, { node, file }) : null;
        const target = declaration && !viaParam ? functionOf(declaration) : null;
        if (target) callers.set(target, [...(callers.get(target) ?? []), { node, file }]);
        if (viaParam) throughParams.push(viaParam);
      });
    }
    index.callers = callers;
    for (const { fn: holder, position, call } of throughParams)
      for (const target of passedFunctions(holder, position, index)) callers.set(target, [...(callers.get(target) ?? []), call]);
  }
  return index.callers.get(fn) ?? [];
}

// The functions the callers of a function hand over at one position: `run(save)` makes `save` reach the calls `run` makes of it.
function passedFunctions(holder: AstNode, position: number, index: CodeIndex, hops = 0): AstNode[] {
  if (hops > MAX_HOPS) return [];
  return (index.callers?.get(holder) ?? []).flatMap((caller) => {
    const argument = children(caller.node, 'arguments')[position];
    if (!argument) return [];
    if (FUNCTIONS.has(argument.type)) return [argument];
    const declaration = argument.type === 'Identifier' ? declarationOf({ node: argument, file: caller.file }, index) : null;
    // Handed on again from a parameter: `function valueText(t) { textOf(t) }`.
    const forwarded = declaration ? paramCall(argument, declaration, caller) : null;
    if (forwarded) return passedFunctions(forwarded.fn, forwarded.position, index, hops + 1);
    const target = declaration ? functionOf(declaration) : null;
    return target ? [target] : [];
  });
}
