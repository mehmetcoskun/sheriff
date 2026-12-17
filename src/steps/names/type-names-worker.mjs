// Runs under node: TypeScript 7's checker API needs node's own streams, and node does not strip types inside node_modules.
import { existsSync, readFileSync, realpathSync } from 'node:fs';
import { createRequire } from 'node:module';
import { join } from 'node:path';

const FIRST_NATIVE_MAJOR = 7;
const TYPE = 'type';
// The native checker hands out case-folded paths; the system's own realpath restores the case the file has on disk.
const real = (file) => (existsSync(file) ? realpathSync.native(file) : file);
const ORIGIN = 'origin';
const PROPS = 'props';
const LITERAL = 'literal';
const COMPARE = 'compare';
const CASE = 'case';
const CALL_SIGNATURE = 0;
const CONTRACT = 'contract';
const NODE_MODULES = '/node_modules/';

// The node a query names: same text, ending where the name ends (TypeScript counts leading trivia into pos).
function findIdentifier(root, query) {
  let found = null;
  const visit = (node) => {
    if (found || node.pos > query.end || node.end < query.end) return;
    if (node.end === query.end && node.text === query.name) found = node;
    else node.forEachChild(visit);
  };
  root.forEachChild(visit);
  return found;
}

// A forwarded key lands on a property of the receiving props or options type; a destructured key comes from a property of the destructured type.
function holderType(checker, node, kind) {
  const container = node.parent?.parent;
  if (!container) return undefined;
  const type = kind === ORIGIN ? checker.getTypeAtLocation(container) : checker.getContextualType(container);
  // An optional options parameter makes the type `Options | undefined`, which has no properties of its own.
  return type ? checker.getNonNullableType(type) : undefined;
}

// Wrappers that hand a value on unchanged: a JSX expression container, parentheses, `x!`, `x as T`, and the value side of `x ?? fallback`.
function unwrapped(value) {
  if (value.expression && !value.name && !value.arguments) return unwrapped(value.expression);
  return value.left && value.operatorToken ? unwrapped(value.left) : value;
}

// What a forwarded value reads: `{ open }`, `open: state.open` and `open={open}` name the declaration the value comes from.
function valueSymbol(checker, key) {
  const holder = key.parent;
  if (!holder || holder.name !== key) return undefined;
  if (holder.initializer) {
    const value = unwrapped(holder.initializer);
    return checker.getSymbolAtLocation(value.name ?? value);
  }
  // Only an object literal's shorthand has a value symbol; a bare JSX attribute such as `<input disabled />` has none.
  try {
    return checker.getShorthandAssignmentValueSymbol(holder);
  } catch {
    return undefined;
  }
}

// A class or interface member that restates a member of what it implements or extends keeps that member's name.
function inheritedDeclarations(checker, node) {
  const member = node.parent;
  const owner = member?.name === node ? member.parent : undefined;
  const clauses = owner?.heritageClauses ?? [];
  return clauses.flatMap((clause) =>
    (clause.types ?? []).flatMap((typeNode) => {
      const type = checker.getTypeAtLocation(typeNode);
      return type ? (checker.getPropertyOfType(type, node.text)?.declarations ?? []) : [];
    }),
  );
}

// The parameter a name sits in, however deep in its destructuring; native nodes are fresh views, so they compare by span.
function parameterOf(node) {
  for (let current = node; current.parent; current = current.parent) {
    const list = current.parent.parameters;
    if (list && Array.from(list).some((parameter) => parameter.pos === current.pos && parameter.end === current.end)) return current;
  }
  return null;
}

// Every declaration of a component's props, union and intersection members included, so a prop is matched by identity and not by its name.
function propsType(checker, node) {
  const parameter = parameterOf(node);
  if (parameter) return checker.getTypeAtLocation(parameter.name);
  // A component without parameters still names its props through its own type, such as `FC<Props>`.
  const own = checker.getTypeAtLocation(node);
  const [signature] = own ? checker.getSignaturesOfType(own, CALL_SIGNATURE) : [];
  // The native API's raw `parameters` holds unresolved handles; its getter resolves them.
  const [first] = signature?.getParameters?.() ?? signature?.parameters ?? [];
  return first ? checker.getTypeOfSymbolAtLocation(first, node) : undefined;
}

function propsTargets(checker, node, declarationTarget) {
  const type = propsType(checker, node);
  if (!type) return [];
  const parts = type.types ?? [type];
  return parts.flatMap((part) => checker.getPropertiesOfType(part).flatMap((property) => (property.declarations ?? []).map(declarationTarget)));
}

// The type a string meets: the other side of `a === 'x'`, the subject of the switch a `case 'x':` sits in, or the type its place expects.
function metType(checker, node, context) {
  if (context === COMPARE) {
    const holder = node.parent;
    const other = holder?.left?.end === node.end ? holder.right : holder?.left;
    return other ? checker.getTypeAtLocation(other) : undefined;
  }
  if (context === CASE) {
    let current = node.parent;
    while (current && !current.caseBlock) current = current.parent;
    return current ? checker.getTypeAtLocation(current.expression) : undefined;
  }
  return checker.getContextualType(node);
}

// Classic and native checkers name the same questions differently: `isUnion`/`types` against `isUnionType`/`getTypes`.
const isUnion = (type) => (type.isUnionType ? type.isUnionType() : type.isUnion?.()) === true;
const isStringLiteral = (type) => (type.isStringLiteralType ? type.isStringLiteralType() : type.isStringLiteral?.()) === true;
const partsOf = (type) => (isUnion(type) ? Array.from(type.getTypes ? type.getTypes() : type.types) : [type]);

function isNamedLiteral(checker, node, query) {
  const type = metType(checker, node, query.context);
  return type ? partsOf(type).some((part) => isStringLiteral(part) && part.value === query.name) : false;
}

const signaturesOf = (checker, type) => (type ? Array.from(checker.getSignaturesOfType(type, CALL_SIGNATURE)) : []);
const parameterCount = (signature) => Array.from(signature.getParameters?.() ?? signature.parameters ?? []).length;

// The same-named members of what the method's class implements, told by the clause's own keyword token; `extends` is no contract.
function implementedMembers(checker, node, implementsKind) {
  const member = node.parent;
  const owner = member?.name?.end === node.end ? member.parent : undefined;
  const clauses = Array.from(owner?.heritageClauses ?? []).filter((clause) => clause.token === implementsKind);
  return clauses.flatMap((clause) =>
    Array.from(clause.types ?? []).flatMap((typeNode) => {
      const type = checker.getTypeAtLocation(typeNode);
      const property = type ? checker.getPropertyOfType(type, node.text) : undefined;
      return property ? [property] : [];
    }),
  );
}

// A member declared only in a package fixes the method's positional signature; a contract taking any number of arguments fixes no count.
function contractFrom(checker, node, property, declarationTarget) {
  const declarations = Array.from(property.declarations ?? []).map(declarationTarget);
  if (declarations.length === 0 || !declarations.every((target) => target.file.includes(NODE_MODULES))) return null;
  // An optional member is `T | undefined`, whose call signatures are T's.
  const contract = checker.getNonNullableType(checker.getTypeOfSymbolAtLocation(property, node));
  const signatures = signaturesOf(checker, contract);
  if (signatures.length === 0 || signatures.some((signature) => signature.hasRestParameter === true)) return null;
  const own = checker.getTypeAtLocation(node);
  const isAssignable = own !== undefined && checker.isTypeAssignableTo(own, contract);
  return { count: Math.max(...signatures.map(parameterCount)), isAssignable, file: declarations[0].file };
}

// The member of an implemented interface declared in a package, which fixes this method's positional signature; a local interface fixes nothing.
function contractOf(checker, node, implementsKind, declarationTarget) {
  for (const property of implementedMembers(checker, node, implementsKind)) {
    const contract = contractFrom(checker, node, property, declarationTarget);
    if (contract) return contract;
  }
  return null;
}

function answer({ checker, declarationTarget, implementsKind }, node, query) {
  if (query.kind === CONTRACT) return { contract: contractOf(checker, node, implementsKind, declarationTarget) };
  if (query.kind === LITERAL) return { isNamed: isNamedLiteral(checker, node, query) };
  if (query.kind === PROPS) return { targets: propsTargets(checker, node, declarationTarget) };
  if (query.kind === TYPE) {
    const type = checker.getTypeAtLocation(node);
    return { type: type ? checker.typeToString(type) : null, inherited: inheritedDeclarations(checker, node).map(declarationTarget) };
  }
  const holder = holderType(checker, node, query.kind);
  const property = holder && checker.getPropertyOfType(holder, node.text);
  const targets = (property?.declarations ?? []).map(declarationTarget);
  if (query.kind === ORIGIN) return { targets };
  // Only a value handed on under its own name mirrors the receiver; `shouldCreate={shouldCreateOrganization}` renames it.
  const value = valueSymbol(checker, node);
  const sources = value?.name === node.text ? (value.declarations ?? []) : [];
  return { targets, sources: sources.map(declarationTarget) };
}

// A program names its files through the folder it was opened from, which may be a symlink; sheriff asks by real path.
function byRealPath(fileNames, getSourceFile) {
  const own = fileNames.filter((name) => !name.includes('/node_modules/'));
  const names = new Map(own.map((name) => [real(name), name]));
  return (file) => {
    const name = names.get(file);
    return name ? getSourceFile(name) : undefined;
  };
}

function classicProgram(typescriptDir, project) {
  const ts = createRequire(join(typescriptDir, 'package.json'))(typescriptDir);
  const host = { ...ts.sys, onUnRecoverableConfigFileDiagnostic: () => undefined };
  const config = ts.getParsedCommandLineOfConfigFile(project, {}, host);
  if (!config) throw new Error(`tsconfig okunamadı: ${project}`);
  const program = ts.createProgram({ rootNames: config.fileNames, options: config.options, projectReferences: config.projectReferences });
  const declarationTarget = (declaration) => ({ file: real(declaration.getSourceFile().fileName), end: declaration.name?.end ?? declaration.end });
  const names = program.getSourceFiles().map((source) => source.fileName);
  const sourceOf = byRealPath(names, (file) => program.getSourceFile(file));
  return { checker: program.getTypeChecker(), sourceOf, declarationTarget, implementsKind: ts.SyntaxKind.ImplementsKeyword, close: () => undefined };
}

async function nativeProgram(typescriptDir, project) {
  const { API } = await import(join(typescriptDir, 'dist', 'api', 'sync', 'api.js'));
  const { SyntaxKind } = await import(join(typescriptDir, 'dist', 'ast', 'index.js'));
  const api = new API({ cwd: process.cwd() });
  const [opened] = api.updateSnapshot({ openProjects: [project] }).getProjects();
  if (!opened) throw new Error(`tsconfig okunamadı: ${project}`);
  const declarationTarget = (handle) => {
    const declaration = handle.resolve();
    return { file: real(handle.path), end: declaration?.name?.end ?? declaration?.end ?? 0 };
  };
  const sourceOf = byRealPath(opened.program.getSourceFileNames(), (file) => opened.program.getSourceFile(file));
  return { checker: opened.checker, sourceOf, declarationTarget, implementsKind: SyntaxKind.ImplementsKeyword, close: () => api.close() };
}

const input = JSON.parse(readFileSync(0, 'utf8'));
const version = JSON.parse(readFileSync(join(input.typescriptDir, 'package.json'), 'utf8')).version;
const isNative = Number(version.split('.')[0]) >= FIRST_NATIVE_MAJOR;
const program = isNative ? await nativeProgram(input.typescriptDir, input.project) : classicProgram(input.typescriptDir, input.project);
try {
  const answers = input.queries.map((query) => {
    const source = program.sourceOf(query.file);
    const node = source ? findIdentifier(source, query) : null;
    if (node) return { ...query, isFound: true, ...answer(program, node, query) };
    return { ...query, isFound: false, isInProgram: source !== undefined };
  });
  process.stdout.write(JSON.stringify({ answers }));
} finally {
  program.close();
}
