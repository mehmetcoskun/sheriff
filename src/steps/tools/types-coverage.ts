import { existsSync, realpathSync } from 'node:fs';
import { isAbsolute, join } from 'node:path';
import { TYPESCRIPT_FILE } from '#src/source/typescript-files';
import type { Finding } from '#src/types';

export type ProjectRun = { findings: Finding[]; files: string[] };

function realPath(file: string): string {
  return existsSync(file) ? realpathSync(file) : file;
}

// With --listFiles tsc prints each file it checked as an absolute path on its own line, after the diagnostics.
export function splitListedFiles(output: string): { files: string[]; rest: string } {
  const lines = output.split('\n');
  const isListed = (line: string): boolean => isAbsolute(line.trim()) && TYPESCRIPT_FILE.test(line.trim());
  return { files: lines.filter(isListed).map((line) => line.trim()), rest: lines.filter((line) => !isListed(line)).join('\n') };
}

// A file no project includes is never type-checked; an empty or self-referencing tsconfig graph leaves every file out.
export function uncoveredFindings(appDir: string, appFiles: string[], runs: ProjectRun[]): Finding[] {
  // A project tsc could not even start has listed nothing; its tool error is the finding, not every file.
  if (runs.some((run) => run.files.length === 0 && run.findings.some((finding) => finding.file === ''))) return [];
  const checked = new Set(runs.flatMap((run) => run.files.map(realPath)));
  const sources = appFiles.filter((path) => TYPESCRIPT_FILE.test(path));
  const outside = sources.filter((path) => !checked.has(realPath(join(appDir, path))));
  return outside.map((file) => ({ file, text: 'hiçbir tsconfig projesi bu dosyayı kapsamıyor; tip kontrolü dışında kalıyor' }));
}
