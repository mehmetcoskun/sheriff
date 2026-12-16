import { join } from 'node:path';
import { isJsoncFile, parseFileChecked } from '#src/source/parse-jsonc';
import { readText } from '#src/source/read-text';
import type { Finding } from '#src/types';

const JSON_FILE = /\.jsonc?$/;

function lineAt(text: string, offset: number): number {
  return text.slice(0, offset).split('\n').length;
}

async function problemIn(dir: string, path: string): Promise<Finding | null> {
  const text = await readText(join(dir, path));
  const { error, offset } = parseFileChecked(path, text);
  return error === null ? null : { file: path, line: lineAt(text, offset), text: `bozuk ${isJsoncFile(path) ? 'JSONC' : 'JSON'}: ${error}` };
}

// 2.18: a JSON or JSONC file the app keeps that its reader would reject; every reader that falls back to nothing would otherwise hide it.
export async function jsonFileFindings(dir: string, files: string[]): Promise<Finding[]> {
  const found = await Promise.all(files.filter((path) => JSON_FILE.test(path)).map((path) => problemIn(dir, path)));
  return found.filter((finding): finding is Finding => finding !== null);
}
