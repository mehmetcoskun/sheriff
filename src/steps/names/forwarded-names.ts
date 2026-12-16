import { ORIGIN_QUERY, TARGET_QUERY, TYPE_QUERY, type Answer, type Target } from './type-lookup';

const LIBRARY_FILE = /\/node_modules\/|\.d\.[cm]?ts$/;

const keyOf = (target: Target): string => `${target.file.toLowerCase()}:${target.end}`;
const ownKey = (answer: Answer): string => keyOf({ file: answer.file, end: answer.end });

function reachesMirror(targets: Target[] | undefined, mirrored: Set<string>): boolean {
  return (targets ?? []).some((target) => LIBRARY_FILE.test(target.file) || mirrored.has(keyOf(target)));
}

// One round: a value handed to a mirroring property mirrors too, and so does the prop a mirroring binding was destructured from.
function spread(answers: Answer[], mirrored: Set<string>): void {
  for (const answer of answers) {
    if (answer.kind === TARGET_QUERY && reachesMirror(answer.targets, mirrored)) for (const source of answer.sources ?? []) mirrored.add(keyOf(source));
    if (answer.kind === ORIGIN_QUERY && mirrored.has(ownKey(answer))) for (const target of answer.targets ?? []) mirrored.add(keyOf(target));
    if (answer.kind === TYPE_QUERY && reachesMirror(answer.inherited, mirrored)) mirrored.add(ownKey(answer));
  }
}

// A declaration keeps a library's name when its value reaches a library property under that name (linked by symbol) or restates an inherited library member.
export function mirroredNames(answers: Answer[]): Set<Answer> {
  const mirrored = new Set<string>();
  for (let size = -1; size !== mirrored.size;) {
    size = mirrored.size;
    spread(answers, mirrored);
  }
  return new Set(answers.filter((answer) => answer.kind === TYPE_QUERY && mirrored.has(ownKey(answer))));
}
