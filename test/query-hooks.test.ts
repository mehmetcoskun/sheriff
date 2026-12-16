import { describe, expect, it } from 'vitest';
import { queryHookFindings } from '#src/steps/structure/query-hooks';
import { parse } from './fixture';

const QUERY_CALL = [
  "import { useQuery } from '@tanstack/react-query';",
  'export function UserList() {',
  '  const { data } = useQuery(USERS);',
  '  return data;',
  '}',
];

describe('queryHookFindings', () => {
  it('fails a bare useQuery call outside a hook file', () => {
    expect(queryHookFindings(parse('src/user-list.tsx', QUERY_CALL))).toEqual([
      { file: 'src/user-list.tsx', line: 3, column: 20, text: 'sorgu ya da mutasyon adı olan bir use-*.ts hook’unda durmalı' },
    ]);
  });

  it('passes the same call inside a use-*.ts hook file', () => {
    expect(queryHookFindings(parse('src/hooks/use-users.ts', QUERY_CALL))).toEqual([]);
  });

  it('ignores the name when it only appears in a string', () => {
    expect(queryHookFindings(parse('src/a.ts', ["export const label = 'useQuery(x)';"]))).toEqual([]);
  });

  it('follows aliases, namespace imports and every query API, including usePrefetch*', () => {
    const source = parse('src/user-list.tsx', [
      "import { useSuspenseQuery as load, usePrefetchQuery } from '@tanstack/react-query';",
      "import * as rq from '@tanstack/vue-query';",
      'export function UserList() {',
      '  load(USERS);',
      '  usePrefetchQuery(USERS);',
      '  rq.useMutation(SAVE);',
      '  return null;',
      '}',
    ]);
    expect(queryHookFindings(source).map((finding) => finding.line)).toEqual([4, 5, 6]);
  });

  it('allows query client helpers and same-named functions that do not come from tanstack', () => {
    const source = parse('src/user-list.tsx', [
      "import { useQueryClient, useIsFetching } from '@tanstack/react-query';",
      "import { useQuery } from './local-store';",
      'export function UserList() {',
      '  useQueryClient();',
      '  useIsFetching();',
      '  return useQuery();',
      '}',
    ]);
    expect(queryHookFindings(source)).toEqual([]);
  });

  it('allows the call in a private helper hook of a use-*.tsx file', () => {
    const source = parse('src/use-users.tsx', [
      "import { useQuery } from '@tanstack/react-query';",
      'function useRaw() { return useQuery(USERS); }',
      'export function useUsers() { return useRaw(); }',
    ]);
    expect(queryHookFindings(source)).toEqual([]);
  });

  it('follows the API when it is stored, indexed by string or passed on, and leaves a shadowing parameter or local alone', () => {
    const source = parse('src/user-list.tsx', [
      "import { useQuery } from '@tanstack/react-query';",
      "import * as rq from '@tanstack/react-query';",
      'const run = useQuery;',
      "export const indexed = () => rq['useQuery'](USERS);",
      'export const passed = [useQuery].length;',
      'export function shadowed(useQuery: () => number) { return useQuery(); }',
      'export function local() { const useQuery = () => 1; return useQuery(); }',
      'export const label = { useQuery: 1 }.useQuery + run.length;',
    ]);
    expect(queryHookFindings(source).map((finding) => finding.line)).toEqual([3, 4, 5]);
  });

  it('follows the API destructured from a namespace, and honours shadowing in any enclosing block, loop or catch', () => {
    const source = parse('src/user-list.tsx', [
      "import * as rq from '@tanstack/react-query';",
      "import { useQuery } from '@tanstack/react-query';",
      'const { useQuery: load, useMutation } = rq;',
      'export function A() { load({}); return useMutation({}); }',
      'export function B(flag: boolean) { if (flag) { const useQuery = () => 1; return useQuery(); } return 0; }',
      'export function C() { for (const useQuery of [() => 1]) useQuery(); try { return 1; } catch (useQuery) { return useQuery; } }',
      'export function D() { { function useQuery() { return 1; } return useQuery(); } }',
      'export function E() { return useQuery({}); }',
    ]);
    expect(queryHookFindings(source).map((finding) => finding.line)).toEqual([4, 4, 8]);
  });
});

describe('queryHookFindings namespace copies (review 5)', () => {
  it('follows a copied namespace and leaves a parameter named like the namespace alone (review 5)', () => {
    const source = parse('src/user-list.tsx', [
      "import * as rq from '@tanstack/react-query';",
      'const api = rq;',
      'const again = api;',
      'export function A() { return api.useQuery({}); }',
      'export function B() { return again.useMutation({}); }',
      'export function run(rq: { useQuery: () => number }) { return rq.useQuery(); }',
    ]);
    expect(queryHookFindings(source).map((finding) => finding.line)).toEqual([4, 5]);
  });
});

describe('queryHookFindings copies inside functions (review 6)', () => {
  it('follows a namespace copy, a destructuring and parentheses inside a function by their bindings', () => {
    const source = parse('src/list.tsx', [
      "import * as rq from '@tanstack/react-query';",
      'export function load() { const api = rq; return api.useQuery(); }',
      'export function take() { const { useQuery: fetchAll } = rq; return fetchAll(); }',
      'const wrapped = (rq);',
      'export const third = () => wrapped.useQuery();',
      'export function own() { const api = { useQuery: () => 1 }; return api.useQuery(); }',
      'export function hidden(rq: { useQuery: () => number }) { const api = rq; return api.useQuery(); }',
    ]);
    expect(queryHookFindings(source).map((finding) => finding.line)).toEqual([2, 3, 5]);
  });
});
