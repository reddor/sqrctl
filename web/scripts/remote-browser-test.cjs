// The actual browser transport talks to the native JSON-lines engine over a
// disposable WebSocket relay. No user's engine or running server is contacted.
const { spawn } = require('node:child_process');
const { once } = require('node:events');
const path = require('node:path');
const http = require('node:http');
const assert = require('node:assert/strict');
const { WebSocketServer, WebSocket } = require('ws');
const { chromium } = require('playwright');
const webRoot = path.resolve(__dirname, '..');

(async () => {
  const engine = spawn(path.resolve(webRoot, '../build/native', process.platform === 'win32' ? 'sqrctl.exe' : 'sqrctl'), [], { windowsHide: true, stdio: ['pipe', 'pipe', 'pipe'] });
  let engineLog = ''; engine.stderr.on('data', (d) => { engineLog += d; });
  engine.on('error', (e) => { engineLog += e.message; });
  const wss = new WebSocketServer({ host: '127.0.0.1', port: 0 });
  let buffer = '', browser, server;
  const requests = [];
  engine.stdout.on('data', (data) => {
    buffer += data;
    let end;
    while ((end = buffer.indexOf('\n')) >= 0) {
      const line = buffer.slice(0, end).trim(); buffer = buffer.slice(end + 1);
      if (line) for (const socket of wss.clients) if (socket.readyState === WebSocket.OPEN) socket.send(line);
    }
  });
  wss.on('connection', (socket) => socket.on('message', (data) => { requests.push(JSON.parse(data.toString())); engine.stdin.write(data + '\n'); }));
  try {
    await once(wss, 'listening');
    const endpoint = `ws://127.0.0.1:${wss.address().port}`;
    server = spawn(process.execPath, [path.resolve(webRoot, 'node_modules/vite/bin/vite.js'), '--port', '5213', '--strictPort'], { cwd: webRoot, windowsHide: true, stdio: 'ignore' });
    for (let i = 0; i < 60; i++) {
      const up = await new Promise((resolve) => http.get('http://127.0.0.1:5213', (r) => { r.resume(); resolve(r.statusCode === 200); }).on('error', () => resolve(false)));
      if (up) break; await new Promise((resolve) => setTimeout(resolve, 200));
    }
    browser = await chromium.launch({ headless: true, executablePath: process.env.SQRCTL_BROWSER || undefined });
    const page = await browser.newPage();
    const errors = []; page.on('pageerror', (e) => errors.push(e.message));
    await page.goto(`http://127.0.0.1:5213/?wsUrl=${encodeURIComponent(endpoint)}`);
    await page.waitForFunction(() => window.__editor?.getState().connected && window.__editor.getState().document?.nodes.some((n) => n.type === 'audio.output'));
    assert.equal(await page.getByRole('button', { name: /Muted|Audible/ }).count(), 0);
    await page.evaluate(async () => { const s = window.__editor.getState(); await s.createNode('constant', [100, 100]); const id = window.__editor.getState().selected; await s.setParameter(id, 'value', [0.5]); await s.undo(); });
    assert.equal(await page.evaluate(() => Object.keys(window.__editor.getState().document.nodes.find((n) => n.type === 'constant').parameters).length), 0);
    const before = await page.evaluate(() => window.__editor.getState().document);
    for (const socket of wss.clients) socket.close();
    await page.waitForFunction(() => !window.__editor.getState().connected);
    await page.getByRole('button', { name: 'Reconnect', exact: true }).click();
    await page.waitForFunction(() => window.__editor.getState().connected);
    assert.deepEqual(await page.evaluate(() => window.__editor.getState().document), before);
    await page.evaluate(async () => { const s = window.__editor.getState(); await s.renameNode(s.document.nodes.find((n) => n.type === 'constant').id, 'After reconnect'); });
    assert.equal(await page.evaluate(() => window.__editor.getState().lastError), null);
    assert.equal(new Set(requests.map((r) => r.requestId)).size, requests.length);
    for (const socket of wss.clients) socket.send(JSON.stringify({ v: 1, kind: 'event', event: 'resync_required' }));
    await page.waitForFunction(() => window.__editor.getState().connected);
    await page.waitForFunction(() => window.__editor.getState().document.nodes.some((n) => n.name === 'After reconnect'));
    const count = requests.filter((r) => r.method === 'subscribe').length;
    for (let i = 0; i < 30 && requests.filter((r) => r.method === 'subscribe').length <= 2; i++) await new Promise((resolve) => setTimeout(resolve, 100));
    assert.ok(requests.filter((r) => r.method === 'subscribe').length >= 3, `resubscribed (${count})`);
    assert.deepEqual(errors, []);
    console.log('Remote browser: native edits/reset/undo, disconnect state, original endpoint reconnect, unique request IDs and subscription resync passed.');
  } catch (error) { console.error(engineLog); throw error; }
  finally {
    if (browser) await browser.close();
    for (const socket of wss.clients) socket.terminate();
    await new Promise((resolve) => wss.close(resolve));
    if (server) server.kill();
    engine.stdin.end();
    if (engine.exitCode === null) engine.kill();
  }
})().catch((error) => { console.error(error); process.exitCode = 1; });
