import { defineConfig } from 'vitest/config';

// Fixture steps start real tools (bun, prettier, knip, jscpd), which outlast the default five seconds.
const TOOL_TIMEOUT_MS = 60_000;

export default defineConfig({ test: { testTimeout: TOOL_TIMEOUT_MS } });
