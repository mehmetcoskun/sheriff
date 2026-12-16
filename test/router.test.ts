import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { detectRouter } from '#src/apps/router';
import { makeApp, makeProject } from './fixture';

describe('detectRouter', () => {
  it('knows the router from the dependency and its folder from convention or tsr.config.json', async () => {
    const dir = await makeProject({ 'app/_layout.tsx': '', 'web/tsr.config.json': '{ "routesDirectory": "./src/pages" }' });
    expect(await detectRouter(makeApp(dir, { dependencies: ['expo-router'] }))).toEqual({ kind: 'expo', root: 'app' });
    expect(await detectRouter(makeApp(join(dir, 'web'), { dependencies: ['@tanstack/react-router'] }))).toEqual({ kind: 'tanstack', root: 'src/pages' });
    expect(await detectRouter(makeApp(dir, { dependencies: ['@tanstack/react-router'] }))).toEqual({ kind: 'tanstack', root: null });
  });

  it('finds no router without the dependency, or for Expo without an app folder', async () => {
    const dir = await makeProject({ 'src/routes/index.tsx': '' });
    expect(await detectRouter(makeApp(dir, { dependencies: ['react'] }))).toBeNull();
    expect(await detectRouter(makeApp(dir, { dependencies: ['expo-router'] }))).toBeNull();
  });
});
