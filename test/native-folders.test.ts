import { symlink } from 'node:fs/promises';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { runCommand } from '#src/source/run-command';
import { nativeEntries, nativeFolderFindings } from '#src/steps/structure/native-folders';
import { makeApp, makeProject } from './fixture';

const TRACKED = "git'te izleniyor (yerel derleme çıktısı; git'ten çıkarılıp .gitignore'a eklenmeli)";
const OPEN = ".gitignore'da değil (yerel derleme çıktısı; .gitignore'a eklenmeli)";
const expo = makeApp('/app', { dependencies: ['expo'] });

describe('native folders (R3.10, R10.3)', () => {
  it('fails tracked ios/ and android/ files in an Expo app, once per folder', () => {
    const tracked = ['android/app/build.gradle', 'android/gradlew', 'ios/Podfile', 'src/app.tsx'].map((path) => ({ path, mode: '100644' }));
    expect(nativeFolderFindings(expo, [], { tracked, untracked: [] })).toEqual([
      { file: 'ios', text: `ios/ ${TRACKED}` },
      { file: 'android', text: `android/ ${TRACKED}` },
    ]);
  });

  it('names a folder git holds as a submodule or a link, and one only left out of .gitignore apart', () => {
    const tracked = [
      { path: 'ios', mode: '160000' },
      { path: 'android', mode: '120000' },
    ];
    expect(nativeFolderFindings(expo, [], { tracked, untracked: [] }).map((finding) => finding.text)).toEqual([
      "ios/ git'te alt modül olarak izleniyor (yerel derleme çıktısı; git'ten çıkarılıp .gitignore'a eklenmeli)",
      "android/ git'te bağlantı olarak izleniyor (yerel derleme çıktısı; git'ten çıkarılıp .gitignore'a eklenmeli)",
    ]);
    expect(nativeFolderFindings(expo, [], { tracked: [], untracked: ['ios/'] })).toEqual([{ file: 'ios', text: `ios/ ${OPEN}` }]);
  });

  it('passes ignored folders, a folder that only starts with the name, and an app that is not mobile', () => {
    expect(nativeFolderFindings(expo, [], { tracked: [{ path: 'iosx/readme.md', mode: '100644' }], untracked: ['src/ios/icon.ts'] })).toEqual([]);
    expect(nativeFolderFindings(makeApp('/app', { dependencies: ['react'] }), ['ios/notes.md'], null)).toEqual([]);
  });

  it('leaves the native project of a bare React Native app, which has no Expo to write it, alone (R11.4)', () => {
    const bare = makeApp('/app', { dependencies: ['react-native'] });
    expect(nativeFolderFindings(bare, ['ios/Podfile', 'android/gradlew'], null)).toEqual([]);
    const expoBare = makeApp('/app', { dependencies: ['react-native', 'expo'] });
    expect(nativeFolderFindings(expoBare, ['ios/Podfile'], null)).toEqual([{ file: 'ios', text: `ios/ ${TRACKED}` }]);
  });

  it('takes the inventory as tracked outside git', () => {
    expect(nativeFolderFindings(expo, ['ios/Podfile'], null)).toEqual([{ file: 'ios', text: `ios/ ${TRACKED}` }]);
  });

  it('reads tracked, linked and unignored entries from a real repository', async () => {
    const dir = await makeProject({ 'android/gradlew': 'x', 'native/ios/Podfile': 'x', '.gitignore': 'build/' });
    await runCommand(['git', 'init', '-q'], dir);
    await runCommand(['git', 'add', 'android/gradlew'], dir);
    await symlink(join(dir, 'native/ios'), join(dir, 'ios'));
    await runCommand(['git', 'add', 'ios'], dir);
    const entries = await nativeEntries(dir);
    expect(nativeFolderFindings(expo, [], entries).map((finding) => finding.text)).toEqual([
      "ios/ git'te bağlantı olarak izleniyor (yerel derleme çıktısı; git'ten çıkarılıp .gitignore'a eklenmeli)",
      `android/ ${TRACKED}`,
    ]);
    await runCommand(['git', 'rm', '-q', '--cached', 'android/gradlew'], dir);
    expect(nativeFolderFindings(expo, [], await nativeEntries(dir)).map((finding) => finding.text)).toContain(`android/ ${OPEN}`);
  });
});
