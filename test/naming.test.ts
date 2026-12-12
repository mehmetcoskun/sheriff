import { describe, expect, it } from 'vitest';
import { namingFindings } from '#src/steps/structure/naming';

describe('namingFindings', () => {
  it('passes kebab-case files with known dotted suffixes', () => {
    expect([...namingFindings('src/user-card/user-card.tsx'), ...namingFindings('src/users/users.service.spec.ts')]).toEqual([]);
  });

  it('fails a PascalCase file name', () => {
    expect(namingFindings('src/UserCard.tsx')).toEqual([{ file: 'src/UserCard.tsx', text: 'dosya adı küçük harf ve tireli olmalı' }]);
  });

  it('fails a camelCase folder', () => {
    expect(namingFindings('src/userCard/index.ts')).toEqual([{ file: 'src/userCard/index.ts', text: 'klasör adı küçük harf ve tireli olmalı: userCard' }]);
  });

  it('allows TanStack route names only under routes', () => {
    expect([...namingFindings('src/routes/__root.tsx'), ...namingFindings('src/routes/_auth/users.$id.tsx')]).toEqual([]);
    expect(namingFindings('src/pages/$id.tsx')).toHaveLength(1);
  });

  it('allows Expo Router names only under src/app', () => {
    const routes = ['src/app/_layout.tsx', 'src/app/(app)/(home,sales)/sale/[id].tsx', 'src/app/+not-found.tsx', 'src/app/(app)/[...rest].tsx'];
    expect(routes.flatMap((path) => namingFindings(path))).toEqual([]);
    expect(namingFindings('src/features/(group)/list.tsx')).toHaveLength(1);
    expect(namingFindings('src/app/(App)/index.tsx')).toHaveLength(1);
  });
});
