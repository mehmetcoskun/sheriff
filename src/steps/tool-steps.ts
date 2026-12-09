import { packageBin } from '#src/source/package-bin';
import { runCommand } from '#src/source/run-command';
import type { Finding, Step } from '#src/types';

const MAX_TAIL_LINES = 30;
const UNIX_LINT_LINE = /^(.+?):(\d+):\d+: (.*)$/;
const PRETTIER_WARNING = /^\[warn\] (\S+\.\w+)$/;
const TSC_ERROR = /^(\S+?)\((\d+),\d+\): error (.*)$/;
const LOCKFILE_CHANGED = /lockfile had changes/;

function tail(output: string): Finding[] {
  return output
    .trim()
    .split('\n')
    .slice(-MAX_TAIL_LINES)
    .map((text) => ({ file: '', text }));
}

function matches(output: string, pattern: RegExp, toFinding: (match: RegExpMatchArray) => Finding): Finding[] {
  return output.split('\n').flatMap((line) => {
    const match = line.match(pattern);
    return match ? [toFinding(match)] : [];
  });
}

function located(match: RegExpMatchArray): Finding {
  return { file: match[1] ?? '', line: Number(match[2]), text: match[3] ?? '' };
}

function lockfileFindings(code: number, output: string): Finding[] {
  if (code === 0 && !LOCKFILE_CHANGED.test(output)) return [];
  return [{ file: 'package.json', text: 'package.json elle değişmiş ya da bun.lock güncel değil; paketi bun add / bun remove ile kurun.' }];
}

export const packagesStep: Step = {
  key: 'packages',
  title: 'Paketler bun add ile kurulmuş (package.json ve bun.lock uyumlu)',
  appliesTo: () => true,
  run: async (app) => {
    const { code, output } = await runCommand(['bun', 'install', '--frozen-lockfile', '--dry-run'], app.dir);
    return lockfileFindings(code, output);
  },
};

export const typesStep: Step = {
  key: 'types',
  title: 'TypeScript tip kontrolü',
  appliesTo: (app) => app.scripts.includes('typecheck'),
  run: async (app) => {
    const { code, output } = await runCommand(['bun', 'run', 'typecheck'], app.dir);
    if (code === 0) return [];
    const errors = matches(output, TSC_ERROR, located);
    return errors.length > 0 ? errors : tail(output);
  },
};

export const lintStep: Step = {
  key: 'lint',
  title: 'oxlint, 0 hata 0 uyarı',
  appliesTo: (app) => app.scripts.includes('lint'),
  run: async (app) => {
    const { code, output } = await runCommand(['bun', 'run', 'lint', '--format', 'unix', '--deny-warnings'], app.dir);
    if (code === 0) return [];
    const findings = matches(output, UNIX_LINT_LINE, located);
    return findings.length > 0 ? findings : tail(output);
  },
};

export const formatStep: Step = {
  key: 'format',
  title: 'Prettier biçimi (satır 160)',
  appliesTo: (app) => app.sourceDirs.length > 0,
  run: async (app) => {
    const { code, output } = await runCommand(['bun', packageBin('prettier', 'bin/prettier.cjs'), '--check', ...app.sourceDirs], app.dir);
    if (code === 0) return [];
    const files = matches(output, PRETTIER_WARNING, (match) => ({ file: match[1] ?? '', text: 'prettier biçiminde değil' }));
    return files.length > 0 ? files : tail(output);
  },
};

export const testsStep: Step = {
  key: 'tests',
  title: 'Birim testleri',
  appliesTo: (app) => app.scripts.includes('test'),
  run: async (app) => {
    const { code, output } = await runCommand(['bun', 'run', 'test'], app.dir);
    return code === 0 ? [] : tail(output);
  },
};
