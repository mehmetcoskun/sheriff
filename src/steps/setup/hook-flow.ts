import type { AndOr, ShellList, Simple } from '#src/source/shell-script';

// Where a simple command sits: its and-or list and pipeline, whether every run reaches it and whether its statement is the hook's last.
export type Place = {
  simple: Simple;
  andOr: AndOr;
  pipeline: number;
  command: number;
  isConditional: boolean;
  isFinal: boolean;
  // Set for the condition of an `if`: the branch that runs when the condition fails, as in `if ! check; then exit 1; fi`.
  guard?: ShellList;
};

type Scope = { isConditional: boolean; isFinal: boolean; guard?: ShellList };

const EXIT = 'exit';
const SET = 'set';
const NOT = '!';
export const EXEC = 'exec';
const SUCCESS = '0';
const SET_ERREXIT = /^-[a-z]*e[a-z]*$/;
const PIPEFAIL = 'pipefail';
const LONG_OPTION = '-o';
const ERREXIT = 'errexit';
// A shebang such as `#!/bin/sh -e` stops on errors from the first line.
const SHEBANG_ERREXIT = /^#!\S+\s+-[a-z]*e/;

function compoundPlaces(parts: ShellList[], kind: string, scope: Scope, out: Place[]): void {
  parts.forEach((part, index) => {
    // An if's first condition always runs; every other part runs only on some paths.
    const isFirstCondition = kind === 'if' && index === 0;
    const inner: Scope = isFirstCondition
      ? { isConditional: scope.isConditional, isFinal: false, guard: parts[1] }
      : { isConditional: kind !== 'group' || scope.isConditional, isFinal: kind === 'group' && scope.isFinal };
    collect(part, inner, out);
  });
}

function collect(list: ShellList, scope: Scope, out: Place[]): void {
  list.forEach((andOr, index) => {
    const isLast = scope.isFinal && index === list.length - 1;
    andOr.pipelines.forEach((pipeline, position) => {
      const isAfterOr = position > 0 && andOr.operators[position - 1] === '||';
      const own: Scope = { ...scope, isConditional: scope.isConditional || isAfterOr, isFinal: isLast };
      pipeline.forEach((command, at) => {
        if (command.kind === 'simple') out.push({ simple: command, andOr, pipeline: position, command: at, ...own });
        else compoundPlaces(command.parts, command.kind, { ...own, isFinal: isLast && position === andOr.pipelines.length - 1 }, out);
      });
    });
  });
}

export function placesOf(list: ShellList): Place[] {
  const out: Place[] = [];
  collect(list, { isConditional: false, isFinal: true }, out);
  return out;
}

// The words that name the command itself: `exec` and `!` only change how its end and its code are taken.
export function commandWords(simple: Simple): string[] {
  const [first, ...rest] = simple.words;
  return first === EXEC || first === NOT ? rest : simple.words;
}

function isExitWith(simple: Simple | undefined, isFailure: (code: string | undefined) => boolean): boolean {
  return simple?.words[0] === EXIT && isFailure(simple.words[1]);
}

// After `||` a bare `exit` ends with the failed command's own code; `exit 0` would turn the failure into a pass.
function isFailureExit(place: Place): boolean {
  const next = place.andOr.pipelines[place.pipeline + 1]?.[0];
  return next?.kind === 'simple' && isExitWith(next, (code) => code !== SUCCESS);
}

function guardExits(guard: ShellList | undefined): boolean {
  const first = guard?.[0]?.pipelines[0]?.[0];
  return first?.kind === 'simple' && isExitWith(first, (code) => code !== undefined && code !== SUCCESS);
}

// An `exit` that may end the hook with success: `exit 0`, or a bare one not reached through a failure.
export function isSuccessExit(place: Place): boolean {
  const isAfterOr = place.pipeline > 0 && place.andOr.operators[place.pipeline - 1] === '||';
  return isExitWith(place.simple, (code) => code === SUCCESS || (code === undefined && !isAfterOr));
}

export type Shell = { isErrexit: boolean; isPipefail: boolean };

// The options set before a command: set -e makes a failing command end the hook, pipefail keeps a pipeline's failure.
export function shellBefore(places: Place[], body: string, start: number): Shell {
  const sets = places.filter((place) => !place.isConditional && place.simple.words[0] === SET && place.simple.start < start);
  const flags = sets.flatMap((place) => place.simple.words.slice(1));
  const isLong = (name: string): boolean => flags.some((flag, index) => flag === LONG_OPTION && flags[index + 1] === name);
  return { isErrexit: SHEBANG_ERREXIT.test(body) || flags.some((flag) => SET_ERREXIT.test(flag)) || isLong(ERREXIT), isPipefail: isLong(PIPEFAIL) };
}

const SWALLOWED =
  'komuttan sonra satır var; kanca son satırın çıkış koduyla biter, komutun hatası yutulur (komut son satır olmalı, set -e ile başlanmalı ya da || exit 1 eklenmeli)';

// A pipe keeps only the last command's code; an if's condition never stops the hook unless its branch exits.
function enclosingSwallow(place: Place, shell: Shell): string | null {
  const { andOr, pipeline } = place;
  const length = andOr.pipelines[pipeline]?.length ?? 0;
  if (place.command < length - 1 && !shell.isPipefail) return `komut boru hattında, çıkış kodu yutulur (set -o pipefail gerekir): ${andOr.text}`;
  if (!place.guard) return null;
  return place.simple.words[0] === NOT && guardExits(place.guard) ? null : `if koşulundaki komutun hatası kancayı durdurmuyor: ${andOr.text}`;
}

// Why the command's failure would not stop the hook, or null when it does.
export function swallowText(place: Place, shell: Shell): string | null {
  const { andOr, pipeline } = place;
  const enclosing = enclosingSwallow(place, shell);
  if (enclosing !== null || place.guard) return enclosing;
  const after = andOr.operators[pipeline];
  if (after === '||') return isFailureExit(place) ? null : `${andOr.text} komutun hatasını yutar; yalnız || exit 1 geçerli`;
  if (after === '&&' || place.isFinal || place.simple.words[0] === EXEC) return after === '&&' && !place.isFinal ? SWALLOWED : null;
  const isAfterAnd = pipeline > 0;
  if (!shell.isErrexit) return SWALLOWED;
  return isAfterAnd ? `önceki komut başarısız olursa komut atlanır ve kanca geçer: ${andOr.text}` : null;
}
