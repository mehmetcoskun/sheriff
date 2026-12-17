import { parseSource, type ParsedSource } from '#src/source/parse-source';
import { projectFiles } from '#src/source/project-files';
import { bindingOf } from '#src/source/scopes';
import { SOURCE_FILE } from '#src/source/source-files';
import { isValueRead } from '#src/source/value-reads';
import { field, isNode, nameOf, walk, type AstNode } from '#src/source/walk';
import { moduleResolver, requestPath } from '#src/steps/structure/module-resolver';
import type { App, Finding } from '#src/types';
import { KNIP_TEXTS } from './knip-texts';

const UNUSED_EXPORT = `${KNIP_TEXTS['exports'] ?? ''}: `;
const UNUSED_FILE = KNIP_TEXTS['files'];
const COMMONJS_FILE = /\.c?js$/;
const MODULE = 'module';
const EXPORTS = 'exports';

// The keys of a top-level `module.exports = { … }` object; a file that exports anything else is not read here.
function exportedKeys(source: ParsedSource): Set<string> {
  const keys = new Set<string>();
  for (const statement of source.program.body) {
    const assignment = statement.type === 'ExpressionStatement' ? statement.expression : null;
    if (assignment?.type !== 'AssignmentExpression' || assignment.right.type !== 'ObjectExpression') continue;
    const target = assignment.left;
    const isModuleExports = target.type === 'MemberExpression' && !target.computed && nameOf(target.object) === MODULE && nameOf(target.property) === EXPORTS;
    if (!isModuleExports) continue;
    for (const property of assignment.right.properties) if (property.type === 'Property' && !property.computed) keys.add(nameOf(property.key) ?? '');
  }
  return keys;
}

// The member a `binding.x` or `binding['x']` read names; null when the key is computed at run time.
function memberKey(member: AstNode): string | null {
  const property = field(member, 'property');
  if (field(member, 'computed') !== true) return nameOf(property);
  return isNode(property) && property.type === 'Literal' && typeof field(property, 'value') === 'string' ? nameOf(property) : null;
}

type Reads = { keys: Set<string>; dynamic: Finding[] };

// Members read through the default import of the CommonJS file: the import's own binding in scope, read for the value and not only written or deleted.
function readsIn(source: ParsedSource, target: string, resolve: (from: string, request: string) => string | null): Reads {
  const reads: Reads = { keys: new Set(), dynamic: [] };
  const defaults = source.program.body.flatMap((statement) => {
    if (statement.type !== 'ImportDeclaration' || resolve(source.path, statement.source.value) !== target) return [];
    return statement.specifiers.filter((specifier) => specifier.type === 'ImportDefaultSpecifier');
  });
  if (defaults.length === 0) return reads;
  walk(source.program, (node, ancestors) => {
    const object = node.type === 'MemberExpression' ? field(node, 'object') : null;
    const name = isNode(object) && object.type === 'Identifier' ? nameOf(object) : null;
    const declaration = name === null ? null : bindingOf(name, ancestors)?.declaration;
    if (!declaration || !defaults.some((specifier) => specifier.start === declaration.start)) return;
    if (!isValueRead(node, ancestors)) return;
    const key = memberKey(node);
    if (key === null)
      reads.dynamic.push({
        file: source.path,
        ...source.at(node.start),
        text: `${target} varsayılan import üzerinden çalışma anında seçilen anahtarla okunuyor; kesin kullanım sayılmadı`,
      });
    else reads.keys.add(key);
  });
  return reads;
}

// Knip counts a CommonJS object's members only through destructuring `require`; a member read through the file's default import is used all the same.
export async function commonjsReads(app: App, findings: Finding[]): Promise<{ used: Set<Finding>; notes: Finding[] }> {
  const candidates = findings.filter((finding) => COMMONJS_FILE.test(finding.file) && finding.text.startsWith(UNUSED_EXPORT));
  if (candidates.length === 0) return { used: new Set(), notes: [] };
  // A file knip finds unused is no user: what it reads is read by nothing that runs.
  const unusedFiles = new Set(findings.filter((finding) => finding.text === UNUSED_FILE).map((finding) => finding.file));
  const files = (await projectFiles(app)).filter((path) => SOURCE_FILE.test(path) && !unusedFiles.has(path));
  const sources = await Promise.all(files.map((path) => parseSource(app, path)));
  const locate = moduleResolver(app.dir);
  const resolve = (from: string, request: string): string | null => {
    const path = requestPath(from, request, app.aliases);
    return path === null ? null : locate(path);
  };
  const used = new Set<Finding>();
  const notes: Finding[] = [];
  for (const target of new Set(candidates.map((finding) => finding.file))) {
    const owner = sources.find((source) => source.path === target);
    const exported = owner ? exportedKeys(owner) : new Set<string>();
    const reads = sources.map((source) => readsIn(source, target, resolve));
    const keys = new Set(reads.flatMap((read) => [...read.keys]));
    const own = candidates.filter((finding) => finding.file === target);
    for (const finding of own) {
      const name = finding.text.slice(UNUSED_EXPORT.length);
      if (exported.has(name) && keys.has(name)) used.add(finding);
    }
    if (own.some((finding) => !used.has(finding))) notes.push(...reads.flatMap((read) => read.dynamic));
  }
  return { used, notes };
}
