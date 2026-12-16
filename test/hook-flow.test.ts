import { describe, expect, it } from 'vitest';
import { parseShell, shellTokens } from '#src/source/shell-script';
import { preCommitFindings } from '#src/steps/setup/git-hooks';

const CHECK = 'bun run --silent check --quiet';
const hook = (...lines: string[]): string => ['#!/bin/sh', ...lines, ''].join('\n');

describe('shell reader (R12.2)', () => {
  it('keeps quotes, $(…), redirections and comments out of the operators', () => {
    const texts = shellTokens('cd "$(git rev-parse --show-toplevel)" && echo "a;b" 2>&1 # x || y\n').map((token) => token.text);
    expect(texts).toEqual(['cd', '"$(git rev-parse --show-toplevel)"', '&&', 'echo', '"a;b"', '2>&1', '\n']);
  });

  it('reads if, case, loops, functions and groups, and refuses an unclosed construct', () => {
    const list = parseShell('if [ -n "$X" ]; then a; elif b; then c; else d; fi\ncase $1 in x) e;; *) f;; esac\nwhile g; do h; done\nrun() { i; }\n( j )');
    expect(list.map((andOr) => andOr.pipelines[0]?.[0]?.kind)).toEqual(['if', 'case', 'loop', 'function', 'group']);
    expect(() => parseShell('if a; then b')).toThrow();
  });
});

describe('pre-commit flow (R12.2)', () => {
  it('accepts the command on the unconditional path, with || exit, && after it as the last line, set -e and if ! … then exit 1', () => {
    expect(preCommitFindings(hook(`${CHECK} || exit 1`, 'echo bitti'))).toEqual([]);
    expect(preCommitFindings(hook('echo başla', `${CHECK} && echo done`))).toEqual([]);
    expect(preCommitFindings(hook('set -e', `${CHECK}`, 'echo bitti'))).toEqual([]);
    expect(preCommitFindings(hook(`if ! ${CHECK}; then`, '  exit 1', 'fi', 'echo bitti'))).toEqual([]);
    expect(preCommitFindings(hook('cd "$(git rev-parse --show-toplevel)" && exec ' + CHECK))).toEqual([]);
  });

  it('fails a command that runs only on some paths: if, case and after ||', () => {
    expect(preCommitFindings(hook('set -e', 'if [ "$RUN_CHECK" = 1 ]; then', `  ${CHECK}`, 'fi'))).toEqual([
      `komut yalnız koşullu yolda çalışıyor (if, case, döngü, fonksiyon ya da || ardında): ${CHECK}`,
    ]);
    expect(preCommitFindings(hook('case "$SKIP" in', `  "") ${CHECK} ;;`, 'esac'))).toHaveLength(1);
    expect(preCommitFindings(hook(`true || ${CHECK}`))).toHaveLength(1);
  });

  it('fails a success exit on any path before the command, a swallowing ||, a pipe and && with lines after it', () => {
    expect(preCommitFindings(hook('[ -n "$SKIP" ] && exit 0', CHECK))).toEqual([
      'exit komuttan önce kancayı bitirir, komut hiç çalışmaz: [ -n "$SKIP" ] && exit 0',
    ]);
    expect(preCommitFindings(hook(`${CHECK} || exit 0`))).toEqual([`${CHECK} || exit 0 komutun hatasını yutar; yalnız || exit 1 geçerli`]);
    expect(preCommitFindings(hook(`${CHECK} | tee log`))).toEqual([`komut boru hattında, çıkış kodu yutulur (set -o pipefail gerekir): ${CHECK} | tee log`]);
    expect(preCommitFindings(hook('set -e -o pipefail', `${CHECK} | tee log`))).toEqual([]);
    expect(preCommitFindings(hook('set -o pipefail', `${CHECK} | tee log || true`))).toEqual([
      `${CHECK} | tee log || true komutun hatasını yutar; yalnız || exit 1 geçerli`,
    ]);
    expect(preCommitFindings(hook('set -e', `${CHECK} && echo done`, 'echo bitti'))).toHaveLength(1);
    expect(preCommitFindings(hook('set -e', `cd "$(git rev-parse --show-toplevel)" && ${CHECK}`, 'echo bitti'))).toEqual([
      `önceki komut başarısız olursa komut atlanır ve kanca geçer: cd "$(git rev-parse --show-toplevel)" && ${CHECK}`,
    ]);
    expect(preCommitFindings(hook(`if ${CHECK}; then echo ok; fi`))).toEqual([`if koşulundaki komutun hatası kancayı durdurmuyor: ${CHECK}`]);
    expect(preCommitFindings(hook('if a; then'))).toEqual(['kanca kabuk betiği olarak okunamadı: fi bekleniyordu']);
  });
});
