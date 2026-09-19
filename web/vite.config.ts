import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import { createEngineServer } from './vite.engine-plugin';
import { createPwa } from './vite.pwa-plugin';

// The SQRCTL engine ships as compiled WASM + a control worker + an AudioWorklet.
// These files reference each other by relative URL, so they must be served from
// the workspace with their directory layout intact. We expose them at /engine/*
// and load the host as a plain (unbundled) module so its own relative imports
// (../../build/wasm/sqrctl.mjs, ./worklet.mjs, ...) resolve correctly.
export default defineConfig({
  plugins: [react(), createEngineServer(), createPwa()],
  server: {
    port: 5199,
    host: '127.0.0.1',
    // Audio autoplay without a user gesture makes the integration test deterministic.
  },
  worker: { format: 'es' },
  test: {
    // The unit tests are pure logic; node lets the WebSocket test use the real
    // (Node) WebSocket to talk to the bridge. jsdom's WebSocket can't connect.
    environment: 'node',
    globals: true,
    include: ['test/**/*.test.ts', 'test/**/*.test.tsx'],
  },
});
