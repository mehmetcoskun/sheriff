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
  const sources = await Promise.all(all.map(([path]) => parseSource(makeApp(dir), path)));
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
    const tanstack = hook('useA', '{ queryKey: [ROOTS.customers, id], queryFn: () => request(CUSTOMERS) }');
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

const APOLLO = "import { useQuery } from '@apollo/client';";
const keyed = (key: string): string[] => [IMPORT, `export const useKeyed = () => useQuery({ queryKey: ${key}, queryFn: () => fetch('/x') });`];

describe('duplicate queries: static keys and documents (R9.1)', () => {
  it('resolves every static key part, spreads and objects in any key order, as TanStack hashes them', async () => {
    const pairs = [
      ["['x', true]", "['x', true]"],
      ["['x', null]", "['x', null]"],
      ["['x', -1]", "['x', -1]"],
      ["['x', { a: 1, b: 2 }]", "['x', { b: 2, a: 1 }]"],
      ["['x', ...['a']]", "['x', 'a']"],
    ];
    for (const [first = '', second = ''] of pairs) {
      expect(await run({ 'src/use-a.ts': keyed(first), 'src/use-b.ts': keyed(second) })).toHaveLength(1);
    }
    expect(await run({ 'src/use-a.ts': keyed("['x', 1]"), 'src/use-b.ts': keyed("['x', '1']") })).toEqual([]);
  });

  it('takes the key an options spread leaves, options held in a constant and the package namespace', async () => {
    const spread = [IMPORT, "export const useA = () => useQuery({ queryKey: ['x'], ...{ queryKey: ['a'] }, queryFn: () => fetch('/a') });"];
    expect(await run({ 'src/use-a.ts': spread, 'src/use-b.ts': keyed("['x']") })).toEqual([]);
    const held = [IMPORT, "const options = { queryKey: ['held', 'key'], queryFn: () => fetch('/h') };", 'export const useA = () => useQuery(options);'];
    const spaced = [
      "import * as rq from '@tanstack/react-query';",
      "export const useB = () => rq.useQuery({ queryKey: ['held', 'key'], queryFn: () => fetch('/h') });",
    ];
    expect(await run({ 'src/use-a.ts': held, 'src/use-b.ts': spaced })).toEqual([
      'src/use-b.ts:2 aynı queryKey iki sorguda: ["held","key"] (önce: src/use-a.ts:3)',
    ]);
  });

  it('follows a document through a const alias but not a property of the same name', async () => {
    const aliased = [APOLLO, "import { CUSTOMERS } from './documents';", 'const LIST = CUSTOMERS;', 'export const useA = () => useQuery(LIST);'];
    const direct = [APOLLO, "import { CUSTOMERS } from './documents';", 'export const useB = () => useQuery(CUSTOMERS);'];
    expect(await run({ 'src/use-a.ts': aliased, 'src/use-b.ts': direct })).toEqual([
      'src/use-b.ts:3 aynı GraphQL belgesi iki sorguda: CUSTOMERS (önce: src/use-a.ts:4)',
    ]);
    const property = (name: string): string[] => [
      IMPORT,
      `export const ${name} = () => useQuery({ queryKey: ['${name}'], queryFn: () => fetch('/p'), select: (row: { CUSTOMERS: string }) => row.CUSTOMERS });`,
    ];
    expect(await run({ 'src/use-a.ts': property('useA'), 'src/use-b.ts': property('useB') })).toEqual([]);
  });

  it('fails one document only when it is sent with the same static variables', async () => {
    const sent = (name: string, variables: string): string[] => [
      IMPORT,
      "import { CUSTOMERS } from './documents';",
      `export const ${name} = (id: string) => useQuery({ queryKey: ['${name}', id], queryFn: () => request(CUSTOMERS, ${variables}) });`,
    ];
    expect(await run({ 'src/use-a.ts': sent('useA', '{ id }'), 'src/use-b.ts': sent('useB', '{ id, limit: 1 }') })).toEqual([]);
    expect(await run({ 'src/use-a.ts': sent('useA', '{ page: 1, size: 5 }'), 'src/use-b.ts': sent('useB', '{ size: 5, page: 1 }') })).toEqual([
      'src/use-b.ts:3 aynı GraphQL belgesi iki sorguda: CUSTOMERS (önce: src/use-a.ts:3)',
    ]);
    const apollo = (name: string): string[] => [
      APOLLO,
      "import { CUSTOMERS } from './documents';",
      `export const ${name} = (id: string) => useQuery(CUSTOMERS, { variables: { id } });`,
    ];
    expect(await run({ 'src/use-a.ts': apollo('useA'), 'src/use-b.ts': apollo('useB') })).toEqual([]);
  });
});

describe('duplicate queries: what cannot be proven is unknown (R10.0, review 12)', () => {
  const source = (lines: string[], body: string): string[] => [IMPORT, ...lines, `export const useA = () => useQuery(${body});`];

  it('leaves a reassigned or mutated key unknown', async () => {
    const reassigned = source(["let key = ['a'];", "export const change = () => { key = ['b']; };"], "{ queryKey: key, queryFn: () => fetch('/a') }");
    expect(await run({ 'src/use-a.ts': reassigned, 'src/use-b.ts': keyed("['a']") })).toEqual([]);
    const pushed = source(["const key = ['a'];", "key.push('b');"], "{ queryKey: key, queryFn: () => fetch('/a') }");
    expect(await run({ 'src/use-a.ts': pushed, 'src/use-b.ts': keyed("['a', 'b']") })).toEqual([]);
    const assigned = source(["const options = { queryKey: ['a'], queryFn: () => fetch('/a') };", "Object.assign(options, { queryKey: ['b'] });"], 'options');
    expect(await run({ 'src/use-a.ts': assigned, 'src/use-b.ts': keyed("['a']") })).toEqual([]);
  });

  it('reads computed option keys: a static one counts, one that cannot be known leaves the key unknown', async () => {
    const quoted = source([], "{ ['queryKey']: ['x'], queryFn: () => fetch('/a') }");
    expect(await run({ 'src/use-a.ts': quoted, 'src/use-b.ts': keyed("['x']") })).toHaveLength(1);
    const hidden = source(['const name = String(Date.now());'], "{ queryKey: ['x'], [name]: ['y'], queryFn: () => fetch('/a') }");
    expect(await run({ 'src/use-a.ts': hidden, 'src/use-b.ts': keyed("['x']") })).toEqual([]);
    const named = source(["const name = 'queryKey';"], "{ queryKey: ['x'], [name]: ['y'], queryFn: () => fetch('/a') }");
    expect(await run({ 'src/use-a.ts': named, 'src/use-b.ts': keyed("['x']") })).toEqual([]);
  });
});

describe('duplicate queries: documents only where a query sends them (review 12)', () => {
  const MESSAGE = 'aynı GraphQL belgesi iki sorguda: CUSTOMERS';

  it('does not count a document that only stands in meta, select or another option', async () => {
    const first = hook('useA', "{ queryKey: ['a'], queryFn: () => fetch('/a'), meta: { doc: CUSTOMERS } }");
    const second = hook('useB', "{ queryKey: ['b'], queryFn: () => fetch('/b'), meta: { doc: CUSTOMERS } }");
    expect(await run({ 'src/use-a.ts': first, 'src/use-b.ts': second })).toEqual([]);
  });

  it('reads the queryFn of an options object written as a constant, here or in another file', async () => {
    const constant = (name: string, key: string): string[] => [
      ...hook(name, 'options').slice(0, -1),
      "import { request } from './request';",
      `const options = { queryKey: ['${key}'], queryFn: () => request(CUSTOMERS) };`,
      `export const ${name} = () => useQuery(options);`,
    ];
    const found = await run({
      'src/request.ts': ['export const request = (doc: unknown) => doc;'],
      'src/use-a.ts': constant('useA', 'a'),
      'src/use-b.ts': constant('useB', 'b'),
    });
    expect(found).toEqual([`src/use-b.ts:6 ${MESSAGE} (önce: src/use-a.ts:6)`]);
  });

  it('reads a query option and an object passed to the client, with their variables', async () => {
    const urql = (name: string, page: number): string[] => [
      IMPORT,
      "import { CUSTOMERS } from './documents';",
      `export const ${name} = () => useQuery({ query: CUSTOMERS, variables: { page: ${String(page)} } });`,
    ];
    expect(await run({ 'src/use-a.ts': urql('useA', 1), 'src/use-b.ts': urql('useB', 1) })).toEqual([`src/use-b.ts:3 ${MESSAGE} (önce: src/use-a.ts:3)`]);
    expect(await run({ 'src/use-a.ts': urql('useA', 1), 'src/use-b.ts': urql('useB', 2) })).toEqual([]);
    const client = (name: string, key: string): string[] => hook(name, `{ queryKey: ['${key}'], queryFn: () => client.query({ query: CUSTOMERS }) }`);
    expect(await run({ 'src/use-a.ts': client('useA', 'a'), 'src/use-b.ts': client('useB', 'b') })).toEqual([
      `src/use-b.ts:4 ${MESSAGE} (önce: src/use-a.ts:4)`,
    ]);
  });
});

describe('duplicate queries: transformers and document identity (review 13)', () => {
  const MESSAGE = 'aynı GraphQL belgesi iki sorguda: CUSTOMERS';
  const printed = (name: string, id: number): string[] => [
    ...hook(name, '').slice(0, -1),
    "import { print } from 'graphql';",
    `export const ${name} = () => useQuery({ queryKey: ['user', ${String(id)}], queryFn: () => request(print(CUSTOMERS), { id: ${String(id)} }) });`,
  ];

  it('reads the variables a transformed document is sent with from the outer call', async () => {
    expect(await run({ 'src/use-a.ts': printed('useA', 1), 'src/use-b.ts': printed('useB', 2) })).toEqual([]);
    expect(
      await run({
        'src/use-a.ts': printed('useA', 1),
        'src/use-b.ts': [...printed('useB', 1).slice(0, -1), printed('useB', 1).at(-1)?.replace("['user', 1]", "['other', 1]") ?? ''],
      }),
    ).toEqual([`src/use-b.ts:5 ${MESSAGE} (önce: src/use-a.ts:5)`]);
  });

  it('keeps two functions’ own document constants of one name apart', async () => {
    const own = (name: string, field: string): string[] => [
      `  const QUERY = graphql(\`query ${name} { ${field} }\`);`,
      `  return useQuery({ queryKey: ['${name}'], queryFn: () => request(QUERY) });`,
    ];
    const file = [
      IMPORT,
      "import { graphql } from '@/gql';",
      'export function useA() {',
      ...own('A', 'a'),
      '}',
      'export function useB() {',
      ...own('B', 'b'),
      '}',
    ];
    expect(await run({ 'src/use-both.ts': file })).toEqual([]);
  });
});

describe('duplicate queries: changes through another name and list properties (review 13)', () => {
  const source = (lines: string[], key: string): string[] => [
    IMPORT,
    ...lines,
    `export const useA = () => useQuery({ queryKey: ${key}, queryFn: () => fetch('/a') });`,
  ];

  it('leaves a key changed through another name for the same list unknown', async () => {
    const indirect = source(["const key = ['a'];", 'const other = key;', "other.push('b');"], 'key');
    expect(await run({ 'src/use-a.ts': indirect, 'src/use-b.ts': keyed("['a']") })).toEqual([]);
  });

  it("reads a list's length, and leaves a property it cannot read unknown", async () => {
    const length = source(["const tags = ['a'];"], "['x', tags.length]");
    expect(await run({ 'src/use-a.ts': length, 'src/use-b.ts': keyed("['x', 1]") })).toHaveLength(1);
    expect(await run({ 'src/use-a.ts': length, 'src/use-b.ts': keyed("['x', null]") })).toEqual([]);
    const missing = source(["const tags = ['a'];"], "['x', tags[5]]");
    expect(await run({ 'src/use-a.ts': missing, 'src/use-b.ts': keyed("['x', undefined]") })).toEqual([]);
  });
});

describe('duplicate queries: one entry of a key table (review 13)', () => {
  it('reads the entry asked for, whatever its siblings hold', async () => {
    const table = ["const keys = { list: ['users'], detail: (id: string) => ['users', id], nested: { all: ['users', 'all'] } };"];
    const list = [IMPORT, ...table, "export const useA = () => useQuery({ queryKey: keys.list, queryFn: () => fetch('/a') });"];
    expect(await run({ 'src/use-a.ts': list, 'src/use-b.ts': keyed("['users']") })).toHaveLength(1);
    const nested = [IMPORT, ...table, "export const useA = () => useQuery({ queryKey: keys.nested.all, queryFn: () => fetch('/a') });"];
    expect(await run({ 'src/use-a.ts': nested, 'src/use-b.ts': keyed("['users', 'all']") })).toHaveLength(1);
    const spread = [
      IMPORT,
      "const keys = { list: ['users'], ...extra() };",
      "export const useA = () => useQuery({ queryKey: keys.list, queryFn: () => fetch('/a') });",
    ];
    expect(await run({ 'src/use-a.ts': spread, 'src/use-b.ts': keyed("['users']") })).toEqual([]);
  });
});

describe('duplicate queries: a queryFn declared as a named function (review 13)', () => {
  it('follows the function to the document it sends', async () => {
    const file = (name: string, id: number): string[] => [
      IMPORT,
      "import { graphql } from '@/gql';",
      "import { CUSTOMERS } from './documents';",
      `function load${name}() {`,
      `  return request(CUSTOMERS, { id: ${String(id)} });`,
      '}',
      `export const use${name} = () => useQuery({ queryKey: ['c', '${name}'], queryFn: load${name} });`,
    ];
    const documents = ["import { graphql } from '@/gql';", 'export const CUSTOMERS = graphql(`query Customers { customers { id } }`);'];
    expect(await run({ 'src/documents.ts': documents, 'src/use-a.ts': file('A', 1), 'src/use-b.ts': file('B', 1) })).toHaveLength(1);
    expect(await run({ 'src/documents.ts': documents, 'src/use-a.ts': file('A', 1), 'src/use-b.ts': file('B', 2) })).toEqual([]);
  });
});

describe('duplicate queries: the call that really sends a document (review 14)', () => {
  const MESSAGE = 'aynı GraphQL belgesi iki sorguda: CUSTOMERS';
  const file = (name: string, body: string, extra: string[] = []): string[] => [
    ...hook(name, '').slice(0, -1),
    "import { print } from 'graphql';",
    ...extra,
    `export const ${name} = () => useQuery({ queryKey: ['${name}'], queryFn: () => ${body} });`,
  ];
  const fetchBody = (id: number): string =>
    `fetch('/graphql', { method: 'POST', body: JSON.stringify({ query: print(CUSTOMERS), variables: { id: ${String(id)} } }) })`;

  it('reads a fetch body of JSON.stringify({ query, variables })', async () => {
    expect(await run({ 'src/use-a.ts': file('useA', fetchBody(1)), 'src/use-b.ts': file('useB', fetchBody(2)) })).toEqual([]);
    expect(await run({ 'src/use-a.ts': file('useA', fetchBody(1)), 'src/use-b.ts': file('useB', fetchBody(1)) })).toEqual([
      `src/use-b.ts:5 ${MESSAGE} (önce: src/use-a.ts:5)`,
    ]);
  });

  it('reads the inner call of a wrapper with its own variables', async () => {
    const retried = (id: number): string => `withRetry(request(CUSTOMERS, { id: ${String(id)} }))`;
    const extra = ['declare function withRetry<T>(value: T): T;'];
    expect(await run({ 'src/use-a.ts': file('useA', retried(1), extra), 'src/use-b.ts': file('useB', retried(2), extra) })).toEqual([]);
  });

  it('gives no verdict on a document passed through a wrapper it does not know', async () => {
    const extra = ['declare function wrap<T>(value: T): T;'];
    const wrapped = (id: number): string => `request(wrap(CUSTOMERS), { id: ${String(id)} })`;
    expect(await run({ 'src/use-a.ts': file('useA', wrapped(1), extra), 'src/use-b.ts': file('useB', wrapped(1), extra) })).toEqual([]);
  });
});

describe('duplicate queries: changes through a member, a later reference and a copy (review 14)', () => {
  const source = (lines: string[], key: string): string[] => [
    IMPORT,
    ...lines,
    `export const useA = () => useQuery({ queryKey: ${key}, queryFn: () => fetch('/a') });`,
  ];

  it('leaves a key changed through a name taken from it unknown', async () => {
    const member = source(["const keys = { list: ['users'] };", 'const list = keys.list;', "list.push('active');"], 'keys.list');
    expect(await run({ 'src/use-a.ts': member, 'src/use-b.ts': keyed("['users']") })).toEqual([]);
    const destructured = source(["const keys = { list: ['users'] };", 'const { list } = keys;', "list.push('active');"], 'keys.list');
    expect(await run({ 'src/use-a.ts': destructured, 'src/use-b.ts': keyed("['users']") })).toEqual([]);
    const later = source(["const key = ['users'];", 'let other: string[] = [];', 'other = key;', "other.push('active');"], 'key');
    expect(await run({ 'src/use-a.ts': later, 'src/use-b.ts': keyed("['users']") })).toEqual([]);
  });

  it('keeps a key whose copy alone is changed', async () => {
    const copied = source(["const key = ['users'];", 'const copy = [...key];', "copy.push('active');"], 'key');
    expect(await run({ 'src/use-a.ts': copied, 'src/use-b.ts': keyed("['users']") })).toHaveLength(1);
    const deep = source(["const key = [['users']];", 'const copy = [...key];', "copy[0]?.push('active');"], 'key');
    expect(await run({ 'src/use-a.ts': deep, 'src/use-b.ts': keyed("[['users']]") })).toEqual([]);
  });
});

describe('duplicate queries: a document name bound anew (review 14)', () => {
  it('gives no verdict on a name that may hold another document', async () => {
    const lines = [
      ...hook('useA', '').slice(0, -1),
      "import { gql } from '@apollo/client';",
      'let target = CUSTOMERS;',
      'export const reset = () => {',
      '  target = gql`query Other { other }`;',
      '};',
      'export const useA = () => useQuery(target);',
    ];
    const direct = [...hook('useB', '').slice(0, -1), 'export const useB = () => useQuery(CUSTOMERS);'];
    expect(await run({ 'src/use-a.ts': lines, 'src/use-b.ts': direct })).toEqual([]);
    const kept = lines.filter((line) => !line.includes('reset') && !line.includes('Other') && line !== '};');
    expect(await run({ 'src/use-a.ts': kept, 'src/use-b.ts': direct })).toHaveLength(1);
  });
});

describe('duplicate queries: only known send points and transformers (review 15)', () => {
  const file = (name: string, lines: string[], extra: string[] = []): string[] => [
    ...hook(name, '').slice(0, -1),
    ...extra,
    `export const ${name} = (id: number) => useQuery({ queryKey: ['${name}', id], queryFn: () => {`,
    ...lines,
    '} });',
  ];

  it('reads print through a namespace import', async () => {
    const body = (id: number): string[] => [
      `  return fetch('/graphql', { method: 'POST', body: JSON.stringify({ query: graphql.print(CUSTOMERS), variables: { id: ${String(id)} } }) });`,
    ];
    const extra = ["import * as graphql from 'graphql';"];
    expect(await run({ 'src/use-a.ts': file('useA', body(1), extra), 'src/use-b.ts': file('useB', body(2), extra) })).toEqual([]);
    expect(await run({ 'src/use-a.ts': file('useA', body(1), extra), 'src/use-b.ts': file('useB', body(1), extra) })).toHaveLength(1);
  });

  it('takes a call that only reads the document for no send', async () => {
    const extra = ["import { getOperationName } from '@apollo/client/utilities';"];
    const named = (id: number): string[] => ['  const name = getOperationName(CUSTOMERS);', `  return request(CUSTOMERS, { id: ${String(id)}, name });`];
    expect(await run({ 'src/use-a.ts': file('useA', named(1), extra), 'src/use-b.ts': file('useB', named(2), extra) })).toEqual([]);
    const logged = (id: number): string[] => ['  console.debug(CUSTOMERS);', `  return request(CUSTOMERS, { id: ${String(id)} });`];
    expect(await run({ 'src/use-a.ts': file('useA', logged(1)), 'src/use-b.ts': file('useB', logged(2)) })).toEqual([]);
  });
});
