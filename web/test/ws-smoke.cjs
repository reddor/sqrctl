// Automated proof of the WebSocket transport path. The SQRCTL protocol is
// transport-agnostic; this starts the ws-bridge (which wraps the native engine
// speaking JSON lines), connects a WebSocket client, and verifies hello /
// types / transaction / snapshot round-trips against the real engine.
//
//   node test/ws-smoke.cjs
const { spawn } = require('node:child_process');
const net = require('node:net');
const { WebSocket } = require('ws');
const path = require('node:path');

const webRoot = path.resolve(__dirname, '..');
const port = 8799;

const bridge = spawn('node', [`${webRoot}scripts/ws-bridge.cjs`, '--port', String(port)], {
  stdio: ['ignore', 'pipe', 'pipe'],
});

// Poll the port until the bridge is actually accepting connections, then dial
// over WebSocket. TCP polling is far more reliable than a WebSocket retry loop.
const waitListening = (attempts = 0) =>
  new Promise((resolve) => {
    const s = net.connect(port, '127.0.0.1');
    s.on('connect', () => {
      s.end();
      resolve(true);
    });
    s.on('error', () => {
      if (attempts > 60) return resolve(false);
      setTimeout(() => waitListening(attempts + 1), 400);
    });
  });

const main = async () => {
  const up = await waitListening();
  if (!up) return fail('bridge never ready');

  const ws = new WebSocket(`ws://127.0.0.1:${port}`);
  const pending = {};
  ws.on('message', (ev) => {
    const m = JSON.parse(ev.toString());
    if (m.kind === 'response' && pending[m.requestId]) {
      const p = pending[m.requestId];
      delete pending[m.requestId];
      m.ok ? p.resolve(m.result) : p.reject(new Error(m.error && m.error.message));
    }
  });
  ws.on('error', (e) => fail('ws error: ' + e.message));

  let n = 0;
  const request = (method, params) =>
    new Promise((resolve, reject) => {
      const id = 'r-' + (++n);
      pending[id] = { resolve, reject };
      ws.send(JSON.stringify({ v: 1, kind: 'request', requestId: id, method, params, session: 'client' }));
    });

  try {
    const hello = await request('hello');
    const types = await request('types');
    const res = await request('transaction', {
      operations: [
        { op: 'node.create', id: 'osc-ws', type: 'oscillator' },
        { op: 'node.create', id: 'out-ws', type: 'audio.output' },
        { op: 'connect', from: 'osc-ws', output: 'out', to: 'out-ws', input: 'in' },
      ],
    });
    const snap = await request('snapshot');
    const ids = snap.nodes.map((x) => x.id);
    const ok =
      hello.role === 'master' &&
      types.length > 30 &&
      res.revision &&
      ids.includes('osc-ws') &&
      ids.includes('out-ws');
    console.log(
      `WS PATH: hello=${hello.role} types=${types.length} rev=${res.revision} nodes=${ids.length} => ${ok ? 'PASSED' : 'FAILED'}`,
    );
    ws.close();
    bridge.kill('SIGKILL');
    process.exit(ok ? 0 : 1);
  } catch (error) {
    fail('ERR ' + (error && error.message));
  }
};

const fail = (msg) => {
  console.log('TIMEOUT ' + msg);
  bridge.kill('SIGKILL');
  process.exit(1);
};

main();
setTimeout(() => fail('overall timeout'), 30000);
