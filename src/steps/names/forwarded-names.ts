import type { Answer, Target } from './type-lookup';

const LIBRARY_FILE = /\/node_modules\/|\.d\.[cm]?ts$/;

const keyOf = (file: string, end: number): string => `${file.toLowerCase()}:${end}`;
const declarationKey = (answer: Answer): string => keyOf(answer.file, answer.start + answer.name.length);
const nameKey = (answer: Answer): string => `${answer.file}\n${answer.name}`;

function groupTargets(answers: Answer[]): Map<string, Target[]> {
  const grouped = new Map<string, Target[]>();
  for (const answer of answers) grouped.set(nameKey(answer), [...(grouped.get(nameKey(answer)) ?? []), ...(answer.targets ?? [])]);
  return grouped;
}

// Names a file hands on to a library's property, or to a declaration already known to mirror one.
function forwardingNames(forwards: Map<string, Target[]>, mirroredKeys: Set<string>): Set<string> {
  const names = new Set<string>();
  for (const [name, targets] of forwards) {
    if (targets.some((target) => LIBRARY_FILE.test(target.file) || mirroredKeys.has(keyOf(target.file, target.end)))) names.add(name);
  }
  return names;
}

// A name handed on under the same name to a library's property mirrors that library's API, and so does the declared prop it was destructured from.
export function mirroredNames(named: Answer[], forwards: Answer[], origins: Answer[]): Set<Answer> {
  const forwardTargets = groupTargets(forwards);
  const originTargets = groupTargets(origins);
  const mirroredKeys = new Set<string>();
  for (let size = -1; size !== mirroredKeys.size;) {
    size = mirroredKeys.size;
    const names = forwardingNames(forwardTargets, mirroredKeys);
    for (const origin of [...names].flatMap((name) => originTargets.get(name) ?? [])) mirroredKeys.add(keyOf(origin.file, origin.end));
    for (const answer of named.filter((candidate) => names.has(nameKey(candidate)))) mirroredKeys.add(declarationKey(answer));
  }
  return new Set(named.filter((answer) => mirroredKeys.has(declarationKey(answer))));
}
