import { describe, expect, it } from 'vitest';
import { parseSource } from '#src/source/parse-source';
import { duplicateQueryFindings } from '#src/steps/structure/duplicate-queries';
import { moduleResolver } from '#src/steps/structure/module-resolver';
import { makeApp, makeProject } from './fixture';

const IMPORT = "import { useQuery } from '@tanstack/react-query';";
const SHARED = {
  'src/roots.ts': ["export const ROOTS = { customers: 'customers' } as const;"],
  'src/documents.ts': ["import { graphql } from '@/gql';", 'export const CUSTOMERS = graphql(`query Customers { customers { id } }`);'],
};

const run = async (files: Record<string, string[]>): Promise<string[]> => {
  const all = Object.entries({ ...SHARED, ...files });
  const dir = await makeProject(Object.fromEntries(all.map(([path, lines]) => [path, lines.join('\n')])));
  const sources = await Promise.all(all.map(([path]) => parseSource(dir, path)));
  return duplicateQueryFindings(makeApp(dir), sources, moduleResolver(dir)).map((finding) => `${finding.file}:${String(finding.line)} ${finding.text}`);
};
const hook = (name: string, body: string): string[] => [
  IMPORT,
  "import { ROOTS } from './roots';",
  "import { CUSTOMERS } from './documents';",
  `export const ${name} = (id: string) => useQuery(${body});`,
];

describe('duplicate queries (R3.8)', async () => {
  it('fails the same fully static queryKey in two query calls', async () => {
    const body = "{ queryKey: [ROOTS.customers, 'list'], queryFn: () => fetch('/c') }";
    expect(await run({ 'src/use-a.ts': hook('useA', body), 'src/use-b.ts': hook('useB', body) })).toEqual([
      'src/use-b.ts:4 aynı queryKey iki sorguda: ["customers","list"] (önce: src/use-a.ts:4)',
    ]);
  });

  it('passes a shared root with a different rest, and keys holding a run-time value', async () => {
    const first = hook('useA', "{ queryKey: [ROOTS.customers, 'list'], queryFn: () => fetch('/c') }");
    const second = hook('useB', "{ queryKey: [ROOTS.customers, 'count'], queryFn: () => fetch('/n') }");
    const third = hook('useC', "{ queryKey: [ROOTS.customers, id], queryFn: () => fetch('/i') }");
    const fourth = hook('useD', "{ queryKey: [ROOTS.customers, id], queryFn: () => fetch('/j') }");
    expect(await run({ 'src/use-a.ts': first, 'src/use-b.ts': second, 'src/use-c.ts': third, 'src/use-d.ts': fourth })).toEqual([]);
  });

  it('fails one GraphQL document read by two query calls, through queryFn or as the argument', async () => {
    const tanstack = hook('useA', '{ queryKey: [ROOTS.customers, id], queryFn: () => api(CUSTOMERS) }');
    const apollo = [
      "import { useQuery as useApollo } from '@apollo/client';",
      "import { CUSTOMERS } from './documents';",
      'export const useB = () => useApollo(CUSTOMERS);',
    ];
    expect(await run({ 'src/use-a.ts': tanstack, 'src/use-b.ts': apollo })).toEqual([
      'src/use-b.ts:3 aynı GraphQL belgesi iki sorguda: CUSTOMERS (önce: src/use-a.ts:4)',
    ]);
  });

  it('does not take the app’s own function named useQuery for a query call', async () => {
    const local = (name: string): string[] => [
      'const useQuery = (options: object): object => options;',
      `export const ${name} = () => useQuery({ queryKey: ['x', 'y'] });`,
    ];
    expect(await run({ 'src/use-a.ts': local('useA'), 'src/use-b.ts': local('useB') })).toEqual([]);
  });
});
