import { describe, expect, it } from 'vitest';
import type { Router } from '#src/apps/router';
import { namingFindings } from '#src/steps/structure/naming';

const TANSTACK: Router = { kind: 'tanstack', root: null };
const EXPO: Router = { kind: 'expo', root: 'src/app' };
const failing = (paths: string[], router: Router | null): string[] => paths.filter((path) => namingFindings(path, router).length > 0);

describe('namingFindings', () => {
  it('passes kebab-case files with known dotted suffixes and every source extension', () => {
    expect(failing(['src/user-card/user-card.tsx', 'src/users/users.service.spec.ts', 'src/a/b-c.mjs', 'src/a/b-c.cts'], null)).toEqual([]);
  });

  it('fails a PascalCase file name', () => {
    expect(namingFindings('src/UserCard.tsx', null)).toEqual([{ file: 'src/UserCard.tsx', text: 'dosya adı küçük harf ve tireli olmalı' }]);
  });

  it('fails a camelCase folder', () => {
    expect(namingFindings('src/userCard/index.ts', null)).toEqual([
      { file: 'src/userCard/index.ts', text: 'klasör adı küçük harf ve tireli olmalı: userCard' },
    ]);
  });

  it('reads TanStack names under any routes folder of a TanStack app', () => {
    const valid = [
      'src/routes/__root.tsx',
      'src/routes/_auth/users.$id.tsx',
      'src/routes/files.$.tsx',
      'src/routes/posts_.$postId.edit.tsx',
      'src/routes/(auth)/login.tsx',
      'src/routes/-components/side-bar.tsx',
      'src/routes/script[.]js.tsx',
      'src/renderer/src/routes/_app/index.tsx',
      'src/routes/{-$lang}/about.tsx',
      'src/routes/posts.{-$category}.tsx',
    ];
    expect(failing(valid, TANSTACK)).toEqual([]);
    expect(
      failing(['src/routes/$PostId.tsx', 'src/routes/posts/$PostId/index.tsx', 'src/routes/{-$Lang}.tsx', 'src/routes/{$lang}.tsx'], TANSTACK),
    ).toHaveLength(4);
    expect(failing(['src/routes/userList.tsx', 'src/routes/a..b.tsx', 'src/routes/$Id.tsx', 'src/pages/$id.tsx'], TANSTACK)).toHaveLength(4);
  });

  it('reads Expo Router names only under the app folder of an Expo app', () => {
    const valid = [
      'src/app/_layout.tsx',
      'src/app/(app)/(home,sales)/sale/[id].tsx',
      'src/app/+not-found.tsx',
      'src/app/+html.tsx',
      'src/app/(app)/[...rest].tsx',
      'src/app/(app)/[userId].tsx',
      'src/app/hello+api.ts',
      'src/app/index.ios.tsx',
    ];
    expect(failing(valid, EXPO)).toEqual([]);
    expect(failing(['src/features/(group)/list.tsx', 'src/app/(App)/index.tsx', 'src/app/_helper.tsx', 'src/app/$id.tsx'], EXPO)).toHaveLength(4);
    expect(failing(['src/app/[UserId].tsx', 'src/app/[UserId]/index.tsx', 'src/app/[...Rest].tsx'], EXPO)).toHaveLength(3);
  });

  it('gives no route grammar to an app without a detected router', () => {
    expect(failing(['src/routes/$id.tsx', 'src/app/[id].tsx'], null)).toHaveLength(2);
  });
});
