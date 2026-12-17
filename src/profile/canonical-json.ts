import { isRecord, type JsonValue } from '#src/source/parse-jsonc';

// One spelling per value: object keys sorted, array order kept, so two settings compare by what they mean and not by how they are laid out.
export function canonical(value: JsonValue | undefined): string {
  if (Array.isArray(value)) return `[${value.map(canonical).join(',')}]`;
  if (!isRecord(value)) return JSON.stringify(value ?? null);
  return `{${Object.keys(value)
    .sort()
    .map((key) => `${JSON.stringify(key)}:${canonical(value[key])}`)
    .join(',')}}`;
}
