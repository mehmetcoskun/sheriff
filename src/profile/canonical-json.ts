import { isRecord, type JsonValue } from '#src/source/parse-jsonc';

// A missing key and one set to null are different settings, so the two never compare equal.
const MISSING = 'undefined';

// One spelling per value: object keys sorted, array order kept, so two settings compare by what they mean and not by how they are laid out.
export function canonical(value: JsonValue | undefined): string {
  if (value === undefined) return MISSING;
  if (Array.isArray(value)) return `[${value.map(canonical).join(',')}]`;
  if (!isRecord(value)) return JSON.stringify(value);
  return `{${Object.keys(value)
    .sort()
    .map((key) => `${JSON.stringify(key)}:${canonical(value[key])}`)
    .join(',')}}`;
}
