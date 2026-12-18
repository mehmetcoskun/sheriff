import { parse, printParseErrorCode, visit, type ParseError } from 'jsonc-parser';
import { jsonProblem } from './json-check';

export type JsonValue = string | number | boolean | null | JsonValue[] | { [key: string]: JsonValue };

export type ParsedJson = { value: JsonValue; error: string | null; offset: number };

// The one list of files whose readers take comments and trailing commas: `.jsonc`, TypeScript's (`tsconfig.build.prod.json` too), oxlint's, Turborepo's, Biome's, knip's, ESLint's, sheriff's own, VS Code's and a dev container's settings.
const JSONC_FILE =
  /\.jsonc$|(^|\/)[tj]sconfig([.\w-]*)\.json$|(^|\/)\.?oxlintrc\.json$|(^|\/)(turbo|biome|knip|\.knip|\.eslintrc|sheriff)\.json$|(^|\/)\.vscode\/[^/]+\.json$|(^|\/)\.devcontainer(\/devcontainer)?\.json$/;
const BOM = /^﻿/;

export function isJsoncFile(path: string): boolean {
  return JSONC_FILE.test(path);
}

// JSONC as its tools read it (jsonc-parser, the reader VS Code itself uses): comments and trailing commas, nothing JavaScript adds beyond them.
export function parseJsoncChecked(text: string): ParsedJson {
  const errors: ParseError[] = [];
  // TypeScript and Node read past a leading byte order mark; the offset still counts from the file's own start.
  const body = text.replace(BOM, '');
  const shift = text.length - body.length;
  const value: unknown = parse(body, errors, { allowTrailingComma: true, disallowComments: false, allowEmptyContent: false });
  const [first] = errors;
  return {
    value: isJsonValue(value) ? value : null,
    error: first ? printParseErrorCode(first.error) : null,
    offset: (first?.offset ?? 0) + (first ? shift : 0),
  };
}

// Strict JSON (RFC 8259), as `JSON.parse` and `require` read it; the reason and place come from the strict scanner.
function parseJsonChecked(text: string): ParsedJson {
  try {
    const value: unknown = JSON.parse(text.replace(BOM, ''));
    return { value: isJsonValue(value) ? value : null, error: null, offset: 0 };
  } catch (error) {
    const problem = jsonProblem(text);
    return { value: null, error: problem?.reason ?? String(error), offset: problem?.offset ?? 0 };
  }
}

// A file read the way its own tool reads it.
export function parseFileChecked(path: string, text: string): ParsedJson {
  return isJsoncFile(path) ? parseJsoncChecked(text) : parseJsonChecked(text);
}

// A lenient read for tool output and manifests whose soundness another check reports.
export function parseJsonc(text: string): JsonValue {
  return parseJsoncChecked(text).value;
}

function isJsonValue(value: unknown): value is JsonValue {
  if (value === null || ['string', 'number', 'boolean'].includes(typeof value)) return true;
  if (Array.isArray(value)) return value.every(isJsonValue);
  return typeof value === 'object' && Object.values(value).every(isJsonValue);
}

// A comment in a settings file is the app's own note; a regenerated file would not carry it.
export function hasComments(text: string): boolean {
  let isFound = false;
  visit(text, { onComment: () => (isFound = true) });
  return isFound;
}

export function isRecord(value: JsonValue | undefined): value is { [key: string]: JsonValue } {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

// What a broken settings file is called in a finding: JSONC where comments are allowed, JSON elsewhere.
export function formatName(path: string): string {
  return isJsoncFile(path) ? 'JSONC' : 'JSON';
}

// The items of a JSON list; anything else holds none.
export function arrayItems(value: JsonValue | undefined): JsonValue[] {
  return Array.isArray(value) ? value : [];
}

// A setting that takes one value or a list of them (`extends`, knip's `ignore`); a missing or null one holds none.
export function oneOrMany(value: JsonValue | undefined): JsonValue[] {
  if (Array.isArray(value)) return value;
  return value === undefined || value === null ? [] : [value];
}
