import type { App, Finding } from '#src/types';

// KK 10: a mobile app is built locally (`expo run:ios/android`); the native folders it writes are build output, never in git and never edited by hand.
const NATIVE_FOLDERS = ['ios', 'android'];
const MOBILE_PACKAGES = ['expo', 'react-native'];

// R3.10: a native folder git tracks, or would add because nothing ignores it, in an Expo or React Native app.
export function nativeFolderFindings(app: App, files: string[]): Finding[] {
  if (!MOBILE_PACKAGES.some((name) => app.dependencies.includes(name))) return [];
  return NATIVE_FOLDERS.filter((folder) => files.some((path) => path.startsWith(`${folder}/`))).map((folder) => ({
    file: folder,
    text: `${folder}/ git'e girmez (yerel derleme çıktısı; .gitignore'a eklenmeli)`,
  }));
}
