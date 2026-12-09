import { basename } from 'node:path';
import type { ParsedSource } from '#src/source/parse-source';
import type { Finding } from '#src/types';
import { Visitor, type Expression } from 'oxc-parser';

const QUERY_HOOKS = new Set(['useQuery', 'useMutation', 'useInfiniteQuery', 'useSuspenseQuery', 'useQueries']);
const HOOK_FILE = /^use-[a-z0-9-]+\.tsx?$/;

function calleeName(callee: Expression): string {
  if (callee.type === 'Identifier') return callee.name;
  if (callee.type === 'MemberExpression' && callee.property.type === 'Identifier') return callee.property.name;
  return '';
}

// A query named by its own hook file reads as intent; a bare call in a component reads as plumbing.
export function queryHookFindings(source: ParsedSource): Finding[] {
  if (HOOK_FILE.test(basename(source.path))) return [];
  const findings: Finding[] = [];
  const visitor = new Visitor({
    CallExpression(node) {
      if (!QUERY_HOOKS.has(calleeName(node.callee))) return;
      findings.push({ file: source.path, line: source.lineOf(node.start), text: 'sorgu ya da mutasyon adı olan bir use-*.ts hook’unda durmalı' });
    },
  });
  visitor.visit(source.program);
  return findings;
}
