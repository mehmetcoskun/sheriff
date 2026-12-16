import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { detectRouter } from '#src/apps/router';
import { makeProject } from './fixture';

describe('detectRouter', () => {
  it('knows the router from the dependency and its folder from convention or tsr.config.json', async () => {
    const dir = await makeProject({ 'app/_layout.tsx': '', 'web/tsr.config.json': '{ "routesDirectory": "./src/pages" }' });
    expect(await detectRouter(dir, ['expo-router'])).toEqual({ kind: 'expo', root: 'app' });
    expect(await detectRouter(join(dir, 'web'), ['@tanstack/react-router'])).toEqual({ kind: 'tanstack', root: 'src/pages' });
    expect(await detectRouter(dir, ['@tanstack/react-router'])).toEqual({ kind: 'tanstack', root: null });
  });

  it('drops a trailing separator from routesDirectory', async () => {
    const dir = await makeProject({ 'tsr.config.json': '{ "routesDirectory": "src/screens/" }' });
    expect(await detectRouter(dir, ['@tanstack/react-router'])).toEqual({ kind: 'tanstack', root: 'src/screens' });
  });

  it('finds no router without the dependency, or for Expo without an app folder', async () => {
    const dir = await makeProject({ 'src/routes/index.tsx': '' });
    expect(await detectRouter(dir, ['react'])).toBeNull();
    expect(await detectRouter(dir, ['expo-router'])).toBeNull();
  });
});
