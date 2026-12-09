import type { ParsedSource } from '#src/source/parse-source';
import type { Alias, Finding } from '#src/types';
import { Visitor } from 'oxc-parser';

type ImportSite = { request: string; start: number };

const PARENT = '..';

function isParentRequest(request: string): boolean {
  return request === PARENT || request.startsWith(`${PARENT}/`);
}

function importSites(source: ParsedSource): ImportSite[] {
  const imports = source.module.staticImports.map((entry) => ({ request: entry.moduleRequest.value, start: entry.start }));
  const reexports = source.module.staticExports.flatMap((entry) =>
    entry.entries.flatMap((part) => (part.moduleRequest ? [{ request: part.moduleRequest.value, start: entry.start }] : [])),
  );
  const dynamic: ImportSite[] = [];
  new Visitor({
    ImportExpression(node) {
      if (node.source.type === 'Literal' && typeof node.source.value === 'string') dynamic.push({ request: node.source.value, start: node.start });
    },
  }).visit(source.program);
  return [...imports, ...reexports, ...dynamic];
}

function aliasFor(path: string, aliases: Alias[]): Alias | null {
  const containing = aliases.filter((alias) => alias.target === '' || path.startsWith(`${alias.target}/`));
  const sorted = [...containing].sort((left, right) => right.target.length - left.target.length);
  return sorted[0] ?? aliases[0] ?? null;
}

function suggestion(path: string, aliases: Alias[]): string {
  const alias = aliasFor(path, aliases);
  if (!alias) return 'üst klasöre çıkan import yerine kök takma adı (tsconfig paths ya da package.json imports, ör. @/*) tanımlanıp kullanılmalı';
  return `üst klasöre çıkan import yerine ${alias.prefix} yolu kullanılmalı`;
}

export function importFindings(source: ParsedSource, aliases: Alias[]): Finding[] {
  const parentSites = importSites(source).filter((site) => isParentRequest(site.request));
  const unique = parentSites.filter((site, index) => parentSites.findIndex((other) => other.start === site.start) === index);
  return unique.map((site) => ({ file: source.path, line: source.lineOf(site.start), text: `${suggestion(source.path, aliases)}: ${site.request}` }));
}
