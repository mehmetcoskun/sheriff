import { existsSync } from 'node:fs';
import { join, normalize } from 'node:path';
import { readJsonObject } from '#src/steps/config/read-json';
import type { App } from '#src/types';

export type RouterKind = 'tanstack' | 'expo';
// A null root means every folder named `routes`, as TanStack's plugin options may compute the folder in code.
export type Router = { kind: RouterKind; root: string | null };

const TANSTACK_PACKAGE = '@tanstack/react-router';
const EXPO_PACKAGE = 'expo-router';
const TANSTACK_CONFIG = 'tsr.config.json';
const EXPO_ROOTS = ['src/app', 'app'];

async function tanstackRoot(dir: string): Promise<string | null> {
  const config = await readJsonObject(join(dir, TANSTACK_CONFIG));
  const routes = config?.['routesDirectory'];
  return typeof routes === 'string' ? normalize(routes) : null;
}

// The router is known from the dependency; its folder from the router's own convention or config.
export async function detectRouter(app: App): Promise<Router | null> {
  if (app.dependencies.includes(TANSTACK_PACKAGE)) return { kind: 'tanstack', root: await tanstackRoot(app.dir) };
  if (!app.dependencies.includes(EXPO_PACKAGE)) return null;
  const root = EXPO_ROOTS.find((candidate) => existsSync(join(app.dir, candidate)));
  return root ? { kind: 'expo', root } : null;
}
