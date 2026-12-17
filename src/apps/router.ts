import { existsSync } from 'node:fs';
import { readdir } from 'node:fs/promises';
import { join, normalize } from 'node:path';
import { readText } from '#src/source/read-text';
import { readJsonObject } from '#src/steps/config/read-json';

export type RouterKind = 'tanstack' | 'expo';
// A null root means every folder named `routes`, as TanStack's plugin options may compute the folder in code.
export type Router = { kind: RouterKind; root: string | null };

const TANSTACK_PACKAGE = '@tanstack/react-router';
const EXPO_PACKAGE = 'expo-router';
const TANSTACK_CONFIG = 'tsr.config.json';
const EXPO_ROOTS = ['src/app', 'app'];

const TRAILING_SEPARATORS = /\/+$/;
const VITE_CONFIG = /^vite\.config\.[cm]?[jt]s$/;
const VITE_ROUTES = /routesDirectory\s*:\s*['"`]([^'"`$]+)['"`]/;

// The Vite plugin's option written as a plain string; one computed in code cannot be read and leaves the folder unknown.
async function viteRoutes(dir: string): Promise<string | null> {
  const config = (await readdir(dir)).find((name) => VITE_CONFIG.test(name));
  return config ? (VITE_ROUTES.exec(await readText(join(dir, config)))?.[1] ?? null) : null;
}

async function tanstackRoot(dir: string): Promise<string | null> {
  const config = await readJsonObject(join(dir, TANSTACK_CONFIG));
  const fromConfig = config?.['routesDirectory'];
  const routes = typeof fromConfig === 'string' ? fromConfig : await viteRoutes(dir);
  // `src/screens/` and `./src/screens` name the same folder as `src/screens`.
  return routes === null ? null : normalize(routes).replace(TRAILING_SEPARATORS, '');
}

// The router is known from the dependency; its folder from the router's own convention or config.
export async function detectRouter(dir: string, dependencies: string[]): Promise<Router | null> {
  if (dependencies.includes(TANSTACK_PACKAGE)) return { kind: 'tanstack', root: await tanstackRoot(dir) };
  if (!dependencies.includes(EXPO_PACKAGE)) return null;
  const root = EXPO_ROOTS.find((candidate) => existsSync(join(dir, candidate)));
  return root ? { kind: 'expo', root } : null;
}
