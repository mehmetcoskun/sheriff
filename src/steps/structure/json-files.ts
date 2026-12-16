import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { jsonProblem } from '#src/source/json-check';
import { parseJsoncChecked } from '#src/source/parse-jsonc';
import type { Finding } from '#src/types';

const JSON_FILE = /\.jsonc?$/;
// Files their tools read with comments and trailing commas allowed: `.jsonc`, TypeScript's and VS Code's settings.
const JSONC_FILE = /\.jsonc$|(^|\/)[tj]sconfig(\.[\w-]+)?\.json$|(^|\/)\.vscode\/|(^|\/)\.devcontainer(\.json$|\/)/;

function lineAt(text: string, offset: number): number {
  return text.slice(0, offset).split('\n').length;
}

async function problemIn(dir: string, path: string): Promise<Finding | null> {
  const text = await readFile(join(dir, path), 'utf8');
  if (JSONC_FILE.test(path)) {
    const { error, offset } = parseJsoncChecked(text);
    return error === null ? null : { file: path, line: lineAt(text, offset), text: `bozuk JSONC: ${error}` };
  }
  // JSON.parse first: a sound file, nearly every one, costs nothing more.
  try {
    JSON.parse(text.replace(/^﻿/, ''));
    return null;
  } catch {
    const problem = jsonProblem(text);
    return problem ? { file: path, line: lineAt(text, problem.offset), text: `bozuk JSON: ${problem.reason}` } : null;
  }
}

// 2.18: a JSON or JSONC file the app keeps that its reader would reject; every reader that falls back to nothing would otherwise hide it.
export async function jsonFileFindings(dir: string, files: string[]): Promise<Finding[]> {
  const found = await Promise.all(files.filter((path) => JSON_FILE.test(path)).map((path) => problemIn(dir, path)));
  return found.filter((finding): finding is Finding => finding !== null);
}
