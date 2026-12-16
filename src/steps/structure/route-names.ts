import type { RouterKind } from '#src/apps/router';

const ESCAPED_DOT = '[.]';
const ESCAPE_MARK = '\u0000';
const KEBAB = '[a-z0-9]+(?:[-\\u0000][a-z0-9]+)*';
const PARAM = '[a-z][a-zA-Z0-9]*';
// TanStack: $param, {-$param} (optional), $ (splat), __root, _layout and layout_ , (group), -excluded, each dot a nesting level.
const TANSTACK_SEGMENT = new RegExp(`^(\\$|\\$${PARAM}|\\{-\\$${PARAM}\\}|__root|_?${KEBAB}_?|\\(${KEBAB}\\)|-${KEBAB})$`);
const EXPO_FOLDER = `\\(${KEBAB}(?:,${KEBAB})*\\)|\\[(?:\\.\\.\\.)?${PARAM}\\]|${KEBAB}`;
// Expo Router: (group), (a,b), [param], [...rest], _layout, +not-found, +html, name+api, plus its other reserved + files.
const EXPO_SEGMENT = new RegExp(`^(${EXPO_FOLDER}|_layout|\\+(?:not-found|html|native-intent|middleware)|(?:${KEBAB}|\\[${PARAM}\\])\\+api)$`);
const EXPO_PLATFORM = /\.(ios|android|web|native)$/;

function tanstackName(name: string): boolean {
  return name
    .split(ESCAPED_DOT)
    .join(ESCAPE_MARK)
    .split('.')
    .every((segment) => TANSTACK_SEGMENT.test(segment));
}

export function isRouteName(kind: RouterKind, name: string, isFolder: boolean): boolean {
  if (kind === 'tanstack') return tanstackName(name);
  return isFolder ? new RegExp(`^(${EXPO_FOLDER})$`).test(name) : EXPO_SEGMENT.test(name.replace(EXPO_PLATFORM, ''));
}
