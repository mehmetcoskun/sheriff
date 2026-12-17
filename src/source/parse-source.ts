import { join } from 'node:path';
import { parseSync, type Comment, type EcmaScriptModule, type Program } from 'oxc-parser';
import { readText } from './read-text';

export type ParsedSource = {
  path: string;
  text: string;
  program: Program;
  comments: Comment[];
  module: EcmaScriptModule;
  lineOf: (offset: number) => number;
  at: (offset: number) => Position;
  // Syntax errors the parser recovered from, each where the parser points; a file with any is not what its author meant.
  errors: ParseError[];
};

type ParseError = { message: string; offset: number };

export type Position = { line: number; column: number };

function lineStarts(text: string): number[] {
  const starts = [0];
  for (let index = text.indexOf('\n'); index !== -1; index = text.indexOf('\n', index + 1)) starts.push(index + 1);
  return starts;
}

function lineLookup(text: string): (offset: number) => number {
  const starts = lineStarts(text);
  return (offset) => {
    let low = 0;
    let high = starts.length - 1;
    while (low < high) {
      const middle = Math.ceil((low + high) / 2);
      if ((starts[middle] ?? 0) <= offset) low = middle;
      else high = middle - 1;
    }
    return low + 1;
  };
}

// Columns count from 1 in UTF-16 units, as editors and tsc report them, so two findings on one line stay apart.
function positionLookup(text: string, lineOf: (offset: number) => number): (offset: number) => Position {
  const starts = lineStarts(text);
  return (offset) => {
    const line = lineOf(offset);
    return { line, column: offset - (starts[line - 1] ?? 0) + 1 };
  };
}

// How an app's `.js` files are read: with JSX when the app uses React, React Native or Expo, whose toolchains (Babel, Metro, Vite's React plugin) accept it there.
export type SourceMode = { isJsx: boolean };

const PLAIN: SourceMode = { isJsx: false };
const JSX_PACKAGES = new Set(['react', 'react-native', 'expo']);
const SCRIPT_FILE = /\.[cm]?js$/;

export function sourceModeOf(app: { dependencies: string[] }): SourceMode {
  return { isJsx: app.dependencies.some((name) => JSX_PACKAGES.has(name)) };
}

// `lang` names the language when the path's extension does not, as for a code block of an Astro file.
function languageOf(path: string, mode: SourceMode, lang?: 'ts'): { lang?: 'ts' | 'jsx' } {
  if (lang) return { lang };
  return mode.isJsx && SCRIPT_FILE.test(path) ? { lang: 'jsx' } : {};
}

export function parseText(path: string, text: string, mode: SourceMode = PLAIN, lang?: 'ts'): ParsedSource {
  const result = parseSync(path, text, languageOf(path, mode, lang));
  const lineOf = lineLookup(text);
  const errors = result.errors.map((error) => ({ message: error.message, offset: error.labels[0]?.start ?? 0 }));
  return { path, text, program: result.program, comments: result.comments, module: result.module, lineOf, at: positionLookup(text, lineOf), errors };
}

// Every AST check reads an app's files in the same mode.
export async function parseSource(app: { dir: string; dependencies: string[] }, path: string): Promise<ParsedSource> {
  return parseText(path, await readText(join(app.dir, path)), sourceModeOf(app));
}
