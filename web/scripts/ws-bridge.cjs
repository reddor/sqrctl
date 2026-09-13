// WebSocket bridge: exposes the native `sqrctl` engine (which speaks JSON lines
// on stdin/stdout) as a WebSocket server, so a browser client can connect over
// the network instead of running the engine locally in a WASM AudioWorklet.
//
// Each connection gets a separate engine device session, released on close.
//
//   node scripts/ws-bridge.cjs [--port 8787] [--patch examples/basic.json]
const { spawn } = require('node:child_process');
const path = require('node:path');
const http = require('node:http');
const WebSocket = require('ws');
const { attachSessionBridge } = require('./session-bridge.cjs');
const { FilePresetRepository } = require('./preset-repository.cjs');

const webRoot = path.resolve(__dirname, '..');
const workspaceRoot = path.resolve(webRoot, '..');

const args = process.argv.slice(2);
const portIdx = args.indexOf('--port');
const port = Number(portIdx >= 0 ? args[portIdx + 1] : 8787);
const patchIdx = args.indexOf('--patch');
const patch = patchIdx >= 0 ? args[patchIdx + 1] : undefined;
const libraryIdx = args.indexOf('--preset-dir');
const library = libraryIdx >= 0 ? new FilePresetRepository(path.resolve(args[libraryIdx + 1])) : null;

const engineArgs = [];
if (patch) {
  engineArgs.push('--patch', path.resolve(workspaceRoot, patch));
}
const engine = spawn(path.join(workspaceRoot, 'build', 'native', process.platform === 'win32' ? 'sqrctl.exe' : 'sqrctl'), engineArgs, {
  cwd: workspaceRoot,
  windowsHide: true,
  stdio: ['pipe', 'pipe', 'inherit'],
});
engine.on('exit', (code) => {
  console.error('engine exited', code);
  for (const client of wss.clients) client.close();
  process.exit(code ?? 0);
});

const server = http.createServer();
const wss = new WebSocket.Server({ server });
attachSessionBridge(engine, wss, undefined, library);
server.listen(port, '127.0.0.1', () => {
  console.log(`SQRCTL WebSocket bridge on ws://127.0.0.1:${port}`);
});
