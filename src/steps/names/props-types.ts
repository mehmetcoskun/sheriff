import type { ParsedSource } from '#src/source/parse-source';
import { field, isNode, nameOf, walk, type AstNode } from '#src/source/walk';

// Type names and inline type literals that describe a React component's props, gathered over the whole app.
export type PropsTypes = { names: Set<string>; literals: Set<string> };

const FUNCTIONS = new Set(['FunctionDeclaration', 'FunctionExpression', 'ArrowFunctionExpression']);
const JSX = new Set(['JSXElement', 'JSXFragment']);
const WRAPPERS = new Set(['memo', 'forwardRef']);
const COMPONENT_TYPES = new Set(['FC', 'FunctionComponent', 'ComponentProps', 'PropsWithChildren', 'ComponentType']);
const COMBINED = new Set(['TSIntersectionType', 'TSUnionType']);
const COMPONENT_NAME = /^[A-Z]/;
const DECLARATIONS = new Set(['TSInterfaceDeclaration', 'TSTypeAliasDeclaration']);

const literalKey = (path: string, node: AstNode): string => `${path}:${node.start}`;

function typeName(node: AstNode): string | null {
  const name = field(node, 'typeName');
  if (!isNode(name)) return null;
  return name.type === 'TSQualifiedName' ? nameOf(field(name, 'right')) : nameOf(name);
}

function typeArguments(node: AstNode): AstNode[] {
  const instantiation = field(node, 'typeArguments');
  const params = isNode(instantiation) ? field(instantiation, 'params') : null;
  return Array.isArray(params) ? params.filter(isNode) : [];
}

// `Props`, `Readonly<Props>`, `Base & { open: boolean }`: every named type and literal the annotation is built from.
function collectType(node: unknown, path: string, props: PropsTypes): void {
  if (!isNode(node)) return;
  if (node.type === 'TSTypeLiteral') props.literals.add(literalKey(path, node));
  if (node.type === 'TSTypeReference') {
    const name = typeName(node);
    if (name !== null) props.names.add(name);
    for (const argument of typeArguments(node)) collectType(argument, path, props);
  }
  const types = COMBINED.has(node.type) ? field(node, 'types') : null;
  if (Array.isArray(types)) for (const part of types) collectType(part, path, props);
}

function annotationOf(node: unknown): unknown {
  const annotation = isNode(node) ? field(node, 'typeAnnotation') : null;
  return isNode(annotation) ? field(annotation, 'typeAnnotation') : null;
}

function calleeName(call: AstNode | undefined): string | null {
  if (call?.type !== 'CallExpression') return null;
  const callee = field(call, 'callee');
  if (!isNode(callee)) return null;
  return callee.type === 'MemberExpression' ? nameOf(field(callee, 'property')) : nameOf(callee);
}

// A function is a component when it renders JSX and is named like one, or when memo/forwardRef wraps it.
function isComponent(fn: AstNode, ancestors: AstNode[]): boolean {
  if (WRAPPERS.has(calleeName(ancestors.at(-1)) ?? '')) return true;
  const declarator = ancestors.findLast((ancestor) => ancestor.type === 'VariableDeclarator');
  const name = nameOf(field(fn, 'id')) ?? (declarator ? nameOf(field(declarator, 'id')) : null);
  return name !== null && COMPONENT_NAME.test(name);
}

// `const Button: FC<Props> = …` names the props through the component type.
function componentTypeArguments(declarator: AstNode, path: string, props: PropsTypes): void {
  const annotation = annotationOf(field(declarator, 'id'));
  if (!isNode(annotation) || annotation.type !== 'TSTypeReference' || !COMPONENT_TYPES.has(typeName(annotation) ?? '')) return;
  for (const argument of typeArguments(annotation)) collectType(argument, path, props);
}

function collectSource(source: ParsedSource, props: PropsTypes): void {
  const rendering = new Map<AstNode, AstNode[]>();
  walk(source.program, (node, ancestors) => {
    if (node.type === 'VariableDeclarator') componentTypeArguments(node, source.path, props);
    if (!JSX.has(node.type)) return;
    const index = ancestors.findLastIndex((ancestor) => FUNCTIONS.has(ancestor.type));
    const fn = ancestors[index];
    if (fn && !rendering.has(fn)) rendering.set(fn, ancestors.slice(0, index));
  });
  for (const [fn, ancestors] of rendering) {
    const params = field(fn, 'params');
    if (isComponent(fn, ancestors) && Array.isArray(params)) collectType(annotationOf(params[0]), source.path, props);
  }
}

export function propsTypes(sources: ParsedSource[]): PropsTypes {
  const props: PropsTypes = { names: new Set(), literals: new Set() };
  for (const source of sources) collectSource(source, props);
  return props;
}

// Starts of the members that belong to a props type: inside a props literal or a declaration whose name is a props type.
export function propsMembers(source: ParsedSource, props: PropsTypes): Set<number> {
  const members = new Set<number>();
  walk(source.program, (node, ancestors) => {
    if (node.type !== 'TSPropertySignature') return;
    const isInLiteral = ancestors.some((ancestor) => ancestor.type === 'TSTypeLiteral' && props.literals.has(literalKey(source.path, ancestor)));
    const declaration = ancestors.findLast((ancestor) => DECLARATIONS.has(ancestor.type));
    const isNamed = declaration !== undefined && props.names.has(nameOf(field(declaration, 'id')) ?? '');
    if (isInLiteral || isNamed) members.add(node.start);
  });
  return members;
}
