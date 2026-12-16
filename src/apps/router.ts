import { existsSync } from 'node:fs';
import { join, normalize } from 'node:path';
import { readJsonObject } from '#src/steps/config/read-json';

export type RouterKind = 'tanstack' | 'expo';
// A null root means every folder named `routes`, as TanStack's plugin options may compute the folder in code.
export type Router = { kind: RouterKind; root: string | null };

const TANSTACK_PACKAGE = '@tanstack/react-router';
const EXPO_PACKAGE = 'expo-router';
const TANSTACK_CONFIG = 'tsr.config.json';
const EXPO_ROOTS = ['src/app', 'app'];

const TRAILING_SEPARATORS = /\/+$/;

async function tanstackRoot(dir: string): Promise<string | null> {
  const config = await readJsonObject(join(dir, TANSTACK_CONFIG));
  const routes = config?.['routesDirectory'];
  // `src/screens/` and `./src/screens` name the same folder as `src/screens`.
  return typeof routes === 'string' ? normalize(routes).replace(TRAILING_SEPARATORS, '') : null;
}

// The router is known from the dependency; its folder from the router's own convention or config.
export async function detectRouter(dir: string, dependencies: string[]): Promise<Router | null> {
  if (dependencies.includes(TANSTACK_PACKAGE)) return { kind: 'tanstack', root: await tanstackRoot(dir) };
  if (!dependencies.includes(EXPO_PACKAGE)) return null;
  const root = EXPO_ROOTS.find((candidate) => existsSync(join(dir, candidate)));
  return root ? { kind: 'expo', root } : null;
}
