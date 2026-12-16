import { basename, extname } from 'node:path';
import type { CallExpression, Class, Declaration, ExportDefaultDeclarationKind, Expression, Statement } from 'oxc-parser';
import { kebab } from '#src/source/kebab';
import { REACT_PACKAGE } from '#src/source/known-names';
import type { ParsedSource } from '#src/source/parse-source';
import { reactElementNames, rendersElement, type ReactElementNames } from '#src/source/react-elements';
import { field, isNode, nameOf, walk, type AstNode } from '#src/source/walk';
import type { Finding } from '#src/types';

const COMPONENT_WRAPPERS = ['memo', 'forwardRef'];
const COMPONENT_BASES = ['Component', 'PureComponent'];
// Return types that promise a rendered element.
const ELEMENT_TYPES = new Set(['Element', 'ReactElement', 'ReactNode', 'JSX.Element', 'React.ReactElement', 'React.ReactNode']);
const FUNCTION_TYPES = ['FunctionDeclaration', 'FunctionExpression', 'ArrowFunctionExpression'];

// React's names as this file calls them: `import { memo as cache }` makes `cache(…)` a wrapper.
type ReactNames = { wrappers: Set<string>; bases: Set<string>; elements: ReactElementNames };
const PASCAL_CASE = /^[A-Z][A-Za-z0-9]*$/;
const COMPONENT_FILE = /\.[jt]sx$/;
const ANONYMOUS_COMPONENT = 'adsız default bileşen';

export function isComponentFile(path: string): boolean {
  return COMPONENT_FILE.test(path);
}

function wrapperName(callee: Expression): string {
  if (callee.type === 'Identifier') return callee.name;
  if (callee.type === 'MemberExpression' && callee.property.type === 'Identifier') return callee.property.name;
  return '';
}

// `memo(X)`, `memo(function X() {})` and `memo(forwardRef(…))` are components; the name is the one they wrap, if any.
function reactNames(source: ParsedSource): ReactNames {
  const entries = source.module.staticImports.filter((entry) => REACT_PACKAGE.test(entry.moduleRequest.value)).flatMap((entry) => entry.entries);
  const aliasesOf = (names: string[]): string[] => entries.filter((entry) => names.includes(entry.importName.name ?? '')).map((entry) => entry.localName.value);
  const wrappers = new Set([...COMPONENT_WRAPPERS, ...aliasesOf(COMPONENT_WRAPPERS)]);
  return { wrappers, bases: new Set([...COMPONENT_BASES, ...aliasesOf(COMPONENT_BASES)]), elements: reactElementNames(source) };
}

// `(() => <div />)` and `Panel as FC` are the value inside.
function unwrapped(node: Expression): Expression {
  const isTransparent =
    node.type === 'ParenthesizedExpression' || node.type === 'TSAsExpression' || node.type === 'TSSatisfiesExpression' || node.type === 'TSNonNullExpression';
  return isTransparent ? unwrapped(node.expression) : node;
}

// `memo(X)`, `memo(function X() {})` and `memo(forwardRef(…))` are components; the name is the one they wrap, if any.
function wrappedName(call: CallExpression, react: ReactNames): string | null {
  const [argument] = call.arguments;
  if (argument?.type === 'Identifier') return PASCAL_CASE.test(argument.name) ? argument.name : null;
  if (argument?.type === 'FunctionExpression') return argument.id?.name ?? null;
  return argument?.type === 'CallExpression' && isWrapperCall(argument, react) ? wrappedName(argument, react) : null;
}

function isWrapperCall(node: Expression, react: ReactNames): node is CallExpression {
  return node.type === 'CallExpression' && react.wrappers.has(wrapperName(node.callee));
}

function isComponentClass(node: Class, react: ReactNames): boolean {
  const base = node.superClass;
  if (base?.type === 'Identifier') return react.bases.has(base.name);
  return base?.type === 'MemberExpression' && base.property.type === 'Identifier' && react.bases.has(base.property.name);
}

function typeText(node: AstNode): string {
  const name = field(node, 'typeName');
  if (!isNode(name)) return '';
  return name.type === 'TSQualifiedName' ? `${nameOf(field(name, 'left')) ?? ''}.${nameOf(field(name, 'right')) ?? ''}` : (nameOf(name) ?? '');
}

function contains(node: AstNode, isWanted: (child: AstNode) => boolean): boolean {
  let isFound = false;
  walk(node, (child) => {
    isFound ||= isWanted(child);
  });
  return isFound;
}

// Evidence that a function renders: JSX, React's createElement or a declared element return type. A PascalCase name alone is not.
function isRendering(node: AstNode, react: ReactNames): boolean {
  const returnType = field(node, 'returnType');
  if (isNode(returnType) && contains(returnType, (child) => child.type === 'TSTypeReference' && ELEMENT_TYPES.has(typeText(child)))) return true;
  return rendersElement(node, react.elements);
}

function isComponentValue(init: Expression | null, react: ReactNames): boolean {
  if (!init) return false;
  const value = unwrapped(init);
  if (value.type === 'ArrowFunctionExpression' || value.type === 'FunctionExpression') return isRendering(value, react);
  return isWrapperCall(value, react) || (value.type === 'ClassExpression' && isComponentClass(value, react));
}

function declaredComponents(declaration: Declaration | null, react: ReactNames): string[] {
  if (!declaration) return [];
  if (declaration.type === 'FunctionDeclaration')
    return declaration.id && PASCAL_CASE.test(declaration.id.name) && isRendering(declaration, react) ? [declaration.id.name] : [];
  if (declaration.type === 'ClassDeclaration') return declaration.id && isComponentClass(declaration, react) ? [declaration.id.name] : [];
  if (declaration.type !== 'VariableDeclaration') return [];
  return declaration.declarations.flatMap((declarator) =>
    declarator.id.type === 'Identifier' && PASCAL_CASE.test(declarator.id.name) && isComponentValue(declarator.init, react) ? [declarator.id.name] : [],
  );
}

function localComponents(body: Statement[], react: ReactNames): Set<string> {
  const names = body.flatMap((statement) => {
    if (statement.type === 'ExportNamedDeclaration') return declaredComponents(statement.declaration, react);
    return statement.type === 'FunctionDeclaration' || statement.type === 'VariableDeclaration' || statement.type === 'ClassDeclaration'
      ? declaredComponents(statement, react)
      : [];
  });
  return new Set(names);
}

type FileComponents = { locals: Set<string>; react: ReactNames };

function defaultDeclaration(kind: ExportDefaultDeclarationKind): ExportDefaultDeclarationKind {
  const isDeclaration = kind.type === 'FunctionDeclaration' || kind.type === 'ClassDeclaration' || kind.type === 'TSInterfaceDeclaration';
  return isDeclaration ? kind : unwrapped(kind);
}

// A default export without a name still is a component when it is a wrapper, a component class or a function that renders.
function defaultComponent(kind: ExportDefaultDeclarationKind, file: FileComponents): string[] {
  const declaration = defaultDeclaration(kind);
  if (declaration.type === 'Identifier') return file.locals.has(declaration.name) ? [declaration.name] : [];
  if (declaration.type === 'FunctionDeclaration' && declaration.id) return declaredComponents(declaration, file.react);
  if (declaration.type === 'ClassDeclaration' || declaration.type === 'ClassExpression')
    return isComponentClass(declaration, file.react) ? [declaration.id?.name ?? ANONYMOUS_COMPONENT] : [];
  if (declaration.type === 'CallExpression') return isWrapperCall(declaration, file.react) ? [wrappedName(declaration, file.react) ?? ANONYMOUS_COMPONENT] : [];
  return FUNCTION_TYPES.includes(declaration.type) && isRendering(declaration, file.react) ? [ANONYMOUS_COMPONENT] : [];
}

function exportedNames(statement: Statement, file: FileComponents): string[] {
  if (statement.type === 'ExportDefaultDeclaration') return defaultComponent(statement.declaration, file);
  if (statement.type !== 'ExportNamedDeclaration') return [];
  if (statement.declaration) return declaredComponents(statement.declaration, file.react);
  if (statement.source) return [];
  return statement.specifiers.flatMap((specifier) =>
    specifier.local.type === 'Identifier' && file.locals.has(specifier.local.name) ? [specifier.local.name] : [],
  );
}

export function exportedComponents(source: ParsedSource): string[] {
  const react = reactNames(source);
  const file = { locals: localComponents(source.program.body, react), react };
  // An unnamed default beside a named component is still two components.
  return source.program.body
    .flatMap((statement) => exportedNames(statement, file))
    .filter((name, index, names) => names.indexOf(name) === index || name === ANONYMOUS_COMPONENT);
}

// One exported component per file, in the kebab form of its name, so a component is found by its name alone.
export function componentFindings(source: ParsedSource, isRoute: boolean): Finding[] {
  if (!isComponentFile(source.path)) return [];
  const names = exportedComponents(source);
  if (names.length > 1) return [{ file: source.path, text: `bir dosyada birden çok dışa açık bileşen: ${names.join(', ')}` }];
  const [name] = names;
  if (!name || name === ANONYMOUS_COMPONENT || isRoute) return [];
  const expected = `${kebab(name)}${extname(source.path)}`;
  return basename(source.path) === expected ? [] : [{ file: source.path, text: `${name} bileşeni ${expected} dosyasında durmalı` }];
}
