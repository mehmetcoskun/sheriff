import { format } from 'prettier';
import type { JsonObject } from './oxlint-profile';

const JSON_OPTIONS = { parser: 'json', printWidth: 160, tabWidth: 2, useTabs: false, endOfLine: 'lf' } as const;

// The generated settings are written as Prettier writes JSON, so sheriff's own format check finds them formatted.
export async function settingsText(value: JsonObject): Promise<string> {
  return format(JSON.stringify(value), JSON_OPTIONS);
}
