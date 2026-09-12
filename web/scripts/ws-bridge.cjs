// WebSocket bridge: exposes the native `sqrctl` engine (which speaks JSON lines
// on stdin/stdout) as a WebSocket server, so a browser client can connect over
// the network instead of running the engine locally in a WASM AudioWorklet.
//
// The native host uses a single "cli" session; the bridge relays each request
// line to the engine and each response/event line back to the client. The
// request's requestId is preserved, so the client's own correlation works.
//
//   node scripts/ws-bridge.cjs [--port 8787] [--patch examples/basic.json]
const { spawn } = require('node:child_process');
const path = require('node:path');
const http = require('node:http');
const WebSocket = require('ws');

const webRoot = path.resolve(__dirname, '..');
const workspaceRoot = path.resolve(webRoot, '..');

const args = process.argv.slice(2);
const portIdx = args.indexOf('--port');
const port = Number(portIdx >= 0 ? args[portIdx + 1] : 8787);
const patchIdx = args.indexOf('--patch');
const patch = patchIdx >= 0 ? args[patchIdx + 1] : undefined;

const engineArgs = [];
if (patch) {
  engineArgs.push('--patch', path.resolve(workspaceRoot, patch));
}
const engine = spawn(path.join(webRoot, '..', 'build', 'native', 'sqrctl'), engineArgs, {
  cwd: workspaceRoot,
  stdio: ['pipe', 'pipe', 'inherit'],
});
let buffer = '';
engine.stdout.on('data', (chunk) => {
  buffer += chunk.toString();
  let idx;
  while ((idx = buffer.indexOf('\n')) >= 0) {
    const line = buffer.slice(0, idx).trim();
    buffer = buffer.slice(idx + 1);
    if (!line) continue;
    for (const client of clients) {
      if (client.readyState === WebSocket.OPEN) client.send(line);
    }
  }
});
engine.on('exit', (code) => {
  console.error('engine exited', code);
  for (const client of clients) client.close();
  process.exit(code ?? 0);
});

const server = http.createServer();
const wss = new WebSocket.Server({ server });
const clients = new Set();
wss.on('connection', (ws) => {
  clients.add(ws);
  ws.on('message', (data) => {
    // Each WebSocket frame is one JSON request; forward it as a stdin line.
    engine.stdin.write(data.toString() + '\n');
  });
  ws.on('close', () => clients.delete(ws));
  ws.on('error', () => clients.delete(ws));
});
server.listen(port, '127.0.0.1', () => {
  console.log(`SQRCTL WebSocket bridge on ws://127.0.0.1:${port}`);
});
