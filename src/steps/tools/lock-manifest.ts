import { join } from 'node:path';
import { DEPENDENCY_GROUPS, MANIFEST_FILE } from '#src/source/known-names';
import { isRecord, parseJsonc, type JsonValue } from '#src/source/parse-jsonc';
import { readText } from '#src/source/read-text';
import type { Finding } from '#src/types';

const ROOT_WORKSPACE = '';

function versions(value: JsonValue | undefined): Map<string, string> {
  if (!isRecord(value)) return new Map();
  return new Map(Object.entries(value).map(([name, version]) => [name, JSON.stringify(version)]));
}

function groupDifferences(group: string, manifest: Map<string, string>, locked: Map<string, string>): string[] {
  const names = [...new Set([...manifest.keys(), ...locked.keys()])].sort();
  return names.filter((name) => manifest.get(name) !== locked.get(name)).map((name) => `${group}.${name}`);
}

// bun.lock records each workspace's dependency groups as written, so any difference means the manifest changed without bun add.
export async function lockDifferences(lockFile: string, manifestDir: string, workspace: string): Promise<Finding[]> {
  const lock = parseJsonc(await readText(lockFile));
  // A lockfile without a workspaces table cannot be compared here; the dry run reports why.
  if (!isRecord(lock) || !isRecord(lock['workspaces'])) return [];
  const workspaces = lock['workspaces'];
  const entry = workspaces[workspace];
  const label = workspace === ROOT_WORKSPACE ? 'kök' : workspace;
  if (!isRecord(entry)) return [{ file: MANIFEST_FILE, text: `bun.lock'ta bu workspace (${label}) yok; bun install ile kilit güncellenmeli` }];
  const manifest = parseJsonc(await readText(join(manifestDir, MANIFEST_FILE)));
  const changed = DEPENDENCY_GROUPS.flatMap((group) =>
    groupDifferences(group, versions(isRecord(manifest) ? manifest[group] : undefined), versions(entry[group])),
  );
  return changed.length === 0
    ? []
    : [{ file: MANIFEST_FILE, text: `bun.lock ile uyuşmayan bağımlılık (bun add / bun remove ile değiştirip bun install): ${changed.join(', ')}` }];
}
