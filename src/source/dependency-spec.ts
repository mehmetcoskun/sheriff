import { isRecord, type JsonValue } from './parse-jsonc';

// The version spec a manifest gives a package in one dependency group; null when the group does not name it.
export function specIn(manifest: { [key: string]: JsonValue } | null, group: string, name: string): string | null {
  const entries = manifest?.[group];
  const spec = isRecord(entries) ? entries[name] : undefined;
  return typeof spec === 'string' ? spec : null;
}

// The spec of the first of these groups that names the package.
export function specInGroups(manifest: { [key: string]: JsonValue } | null, groups: string[], name: string): string | null {
  return groups.map((group) => specIn(manifest, group, name)).find((spec) => spec !== null) ?? null;
}
