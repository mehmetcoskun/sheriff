import { queryHookFindings } from '#src/steps/structure/query-hooks';
import { describe, expect, it } from 'vitest';
import { parse } from './fixture';

const QUERY_CALL = ['export function UserList() {', '  const { data } = useQuery(USERS);', '  return data;', '}'];

describe('queryHookFindings', () => {
  it('fails a bare useQuery call outside a hook file', () => {
    expect(queryHookFindings(parse('src/user-list.tsx', QUERY_CALL))).toEqual([
      { file: 'src/user-list.tsx', line: 2, text: 'sorgu ya da mutasyon adı olan bir use-*.ts hook’unda durmalı' },
    ]);
  });

  it('passes the same call inside a use-*.ts hook file', () => {
    expect(queryHookFindings(parse('src/hooks/use-users.ts', QUERY_CALL))).toEqual([]);
  });

  it('ignores the name when it only appears in a string', () => {
    expect(queryHookFindings(parse('src/a.ts', ["export const label = 'useQuery(x)';"]))).toEqual([]);
  });
});
