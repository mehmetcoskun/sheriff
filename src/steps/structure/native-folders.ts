import { runCommand } from '#src/source/run-command';
import type { App, Finding } from '#src/types';

// KK 10: an Expo app is built locally (`expo run:ios/android`); the native folders it writes are build output, never in git and never edited by hand.
const NATIVE_FOLDERS = ['ios', 'android'];
// R11.4: only Expo writes these folders itself; a bare React Native app keeps its own native project in git.
const EXPO_PACKAGE = 'expo';
// How git stores an entry that is the folder itself: a submodule or a symbolic link.
const ENTRY_KINDS: Record<string, string> = { '160000': 'alt modül olarak ', '120000': 'bağlantı olarak ' };
const STAGE_LINE = /^(\d+) \S+ \d+\t(.*)$/;
const OUTPUT = "(yerel derleme çıktısı; git'ten çıkarılıp .gitignore'a eklenmeli)";

// What git holds of the native folders: tracked entries with their mode, and files it would add because nothing ignores them.
export type NativeEntries = { tracked: { path: string; mode: string }[]; untracked: string[] };

function isIn(path: string, folder: string): boolean {
  return path === folder || path.startsWith(`${folder}/`);
}

// Asked of git in the app's folder; null outside a repository.
export async function nativeEntries(dir: string): Promise<NativeEntries | null> {
  const staged = await runCommand(['git', 'ls-files', '-z', '--stage', '--', ...NATIVE_FOLDERS], dir);
  if (staged.code !== 0) return null;
  const others = await runCommand(['git', 'ls-files', '-z', '--others', '--exclude-standard', '--directory', '--', ...NATIVE_FOLDERS], dir);
  const tracked = staged.stdout.split('\0').flatMap((line) => {
    const [, mode, path] = STAGE_LINE.exec(line) ?? [];
    return mode === undefined || path === undefined ? [] : [{ mode, path }];
  });
  return { tracked, untracked: others.code === 0 ? others.stdout.split('\0').filter(Boolean) : [] };
}

function folderFinding(folder: string, entries: NativeEntries): Finding[] {
  const tracked = entries.tracked.find(({ path }) => isIn(path, folder));
  if (tracked) {
    const kind = tracked.path === folder ? (ENTRY_KINDS[tracked.mode] ?? '') : '';
    return [{ file: folder, text: `${folder}/ git'te ${kind}izleniyor ${OUTPUT}` }];
  }
  const isOpen = entries.untracked.some((path) => isIn(path.replace(/\/$/, ''), folder));
  return isOpen ? [{ file: folder, text: `${folder}/ .gitignore'da değil (yerel derleme çıktısı; .gitignore'a eklenmeli)` }] : [];
}

// R3.10/R10.3/R11.4: in an Expo app, a native folder git tracks (its files, or the folder itself as a submodule or link), or would add because nothing ignores it; without git, the inventory's files are taken as tracked.
export function nativeFolderFindings(app: App, files: string[], entries: NativeEntries | null): Finding[] {
  if (!app.dependencies.includes(EXPO_PACKAGE)) return [];
  const known = entries ?? { tracked: files.map((path) => ({ path, mode: '' })), untracked: [] };
  return NATIVE_FOLDERS.flatMap((folder) => folderFinding(folder, known));
}
