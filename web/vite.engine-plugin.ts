import { readFile } from 'node:fs/promises';
import { extname, normalize, resolve, sep } from 'node:path';
import type { Plugin } from 'vite';

// Workspace root is the parent of the web/ project directory.
const workspaceRoot = resolve(process.cwd(), '..');

const MIME: Record<string, string> = {
  '.js': 'text/javascript',
  '.mjs': 'text/javascript',
  '.wasm': 'application/wasm',
  '.json': 'application/json',
  '.html': 'text/html',
};

// Serve the engine (build/ and hosts/) under /engine/* so the existing
// hosts/wasm/host.mjs can resolve its relative imports unchanged. The host
// is loaded by the app as a plain (unbundled) module, so its own relative
// references — ../../build/wasm/sqrctl.mjs, ./worklet.mjs, ./control-worker.mjs —
// resolve against this served tree.
export const createEngineServer = (): Plugin => ({
  name: 'sqrctl-engine',
  async generateBundle() {
    // Preserve the host module's relative URLs in production, including on
    // control-only native servers where every editor needs its own renderer.
    for (const file of ['hosts/wasm/host.mjs', 'hosts/wasm/control-worker.mjs', 'hosts/wasm/worklet.mjs', 'build/wasm/sqrctl.mjs', 'build/wasm/sqrctl.wasm']) {
      this.emitFile({ type: 'asset', fileName: `engine/${file}`, source: await readFile(resolve(workspaceRoot, file)) });
    }
  },
  configureServer(server) {
    server.middlewares.use(async (req, res, next) => {
      const url = req.url ?? '';
      if (!url.startsWith('/engine/')) return next();
      try {
        // Strip any query string (?import, ?v=...) before mapping to a file.
        const pathname = url.slice('/engine/'.length).split('?')[0].split('#')[0];
        const rel = decodeURIComponent(pathname);
        const file = resolve(normalize(workspaceRoot), rel);
        // Guard against path traversal outside the workspace.
        if (file === workspaceRoot || !file.startsWith(workspaceRoot + sep)) {
          res.writeHead(403);
          res.end('Forbidden');
          return;
        }
        const body = await readFile(file);
        res.writeHead(200, {
          'Content-Type': MIME[extname(file)] ?? 'application/octet-stream',
          'Cache-Control': 'no-cache',
        });
        res.end(body);
      } catch {
        res.writeHead(404);
        res.end('Not found');
      }
    });
  },
});
