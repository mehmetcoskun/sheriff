// Runs under node: TypeScript 7's checker API needs node's own streams, and node does not strip types inside node_modules.
import { existsSync, readFileSync, realpathSync } from 'node:fs';
import { createRequire } from 'node:module';
import { join } from 'node:path';

const FIRST_NATIVE_MAJOR = 7;
const TYPE = 'type';
const real = (file) => (existsSync(file) ? realpathSync(file) : file);
const ORIGIN = 'origin';
const MEMBER = 'member';

// The identifier a query names: same text, ending where the name ends (TypeScript counts leading trivia into pos).
function findIdentifier(root, query) {
  const end = query.start + query.name.length;
  let found = null;
  const visit = (node) => {
    if (found || node.pos > end || node.end < end) return;
    if (node.end === end && node.text === query.name) found = node;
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

function answer(checker, node, query, declarationTarget) {
  if (query.kind === TYPE) {
    const type = checker.getTypeAtLocation(node);
    return { type: type ? checker.typeToString(type) : null };
  }
  const holder = query.kind === MEMBER ? undefined : holderType(checker, node, query.kind);
  const property = query.kind === MEMBER ? checker.getSymbolAtLocation(node) : holder && checker.getPropertyOfType(holder, node.text);
  return { targets: (property?.declarations ?? []).map(declarationTarget) };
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
  return { checker: program.getTypeChecker(), sourceOf: byRealPath(names, (file) => program.getSourceFile(file)), declarationTarget, close: () => undefined };
}

async function nativeProgram(typescriptDir, project) {
  const { API } = await import(join(typescriptDir, 'dist', 'api', 'sync', 'api.js'));
  const api = new API({ cwd: process.cwd() });
  const [opened] = api.updateSnapshot({ openProjects: [project] }).getProjects();
  if (!opened) throw new Error(`tsconfig okunamadı: ${project}`);
  const declarationTarget = (handle) => {
    const declaration = handle.resolve();
    return { file: real(handle.path), end: declaration?.name?.end ?? declaration?.end ?? 0 };
  };
  const sourceOf = byRealPath(opened.program.getSourceFileNames(), (file) => opened.program.getSourceFile(file));
  return { checker: opened.checker, sourceOf, declarationTarget, close: () => api.close() };
}

const input = JSON.parse(readFileSync(0, 'utf8'));
const version = JSON.parse(readFileSync(join(input.typescriptDir, 'package.json'), 'utf8')).version;
const isNative = Number(version.split('.')[0]) >= FIRST_NATIVE_MAJOR;
const program = isNative ? await nativeProgram(input.typescriptDir, input.project) : classicProgram(input.typescriptDir, input.project);
try {
  const answers = input.queries.map((query) => {
    const source = program.sourceOf(query.file);
    const node = source ? findIdentifier(source, query) : null;
    return node ? { ...query, isFound: true, ...answer(program.checker, node, query, program.declarationTarget) } : { ...query, isFound: false };
  });
  process.stdout.write(JSON.stringify({ answers }));
} finally {
  program.close();
}
