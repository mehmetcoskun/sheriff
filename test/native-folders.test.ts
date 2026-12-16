import { describe, expect, it } from 'vitest';
import { nativeFolderFindings } from '#src/steps/structure/native-folders';
import { makeApp } from './fixture';

describe('native folders (R3.10)', () => {
  it('fails ios/ and android/ in git in an Expo app, once per folder', () => {
    const app = makeApp('/app', { dependencies: ['expo'] });
    expect(nativeFolderFindings(app, ['android/app/build.gradle', 'android/gradlew', 'ios/Podfile', 'src/app.tsx'])).toEqual([
      { file: 'ios', text: "ios/ git'e girmez (yerel derleme çıktısı; .gitignore'a eklenmeli)" },
      { file: 'android', text: "android/ git'e girmez (yerel derleme çıktısı; .gitignore'a eklenmeli)" },
    ]);
  });

  it('passes a mobile app whose native folders git ignores, and a folder that only starts with the name', () => {
    const app = makeApp('/app', { dependencies: ['react-native'] });
    expect(nativeFolderFindings(app, ['src/app.tsx', 'iosx/readme.md', 'src/ios/icon.ts'])).toEqual([]);
  });

  it('leaves an app that is not mobile alone', () => {
    expect(nativeFolderFindings(makeApp('/app', { dependencies: ['react'] }), ['ios/notes.md'])).toEqual([]);
  });
});
