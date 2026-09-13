// The actual browser transport talks to the native JSON-lines engine over a
// disposable WebSocket relay. No user's engine or running server is contacted.
const { spawn } = require('node:child_process');
const { once } = require('node:events');
const path = require('node:path');
const http = require('node:http');
const assert = require('node:assert/strict');
const { WebSocketServer, WebSocket } = require('ws');
const { chromium } = require('playwright');
const { attachSessionBridge } = require('./session-bridge.cjs');
const webRoot = path.resolve(__dirname, '..');

(async () => {
  const engine = spawn(path.resolve(webRoot, '../build/native', process.platform === 'win32' ? 'sqrctl.exe' : 'sqrctl'), [], { windowsHide: true, stdio: ['pipe', 'pipe', 'pipe'] });
  let engineLog = ''; engine.stderr.on('data', (d) => { engineLog += d; });
  engine.on('error', (e) => { engineLog += e.message; });
  const wss = new WebSocketServer({ host: '127.0.0.1', port: 0 });
  let browser, server;
  const requests = [];
  attachSessionBridge(engine, wss, (request) => requests.push(request));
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

    await page.evaluate(async () => { const s = window.__editor.getState(); await s.createNode('midi.input', [150, 300]); await s.renameNode(window.__editor.getState().selected, 'Reloadable keys'); });
    const keyboardId = await page.evaluate(() => window.__editor.getState().selected);
    await page.getByRole('button', { name: 'Enable keyboard', exact: true }).click();
    await page.waitForFunction((id) => window.__editor.getState().keyboardNode === id, keyboardId);
    const owner = await page.evaluate((id) => window.__editor.getState().document.nodes.find((n) => n.id === id).data.owner, keyboardId);
    const second = await browser.newPage();
    second.on('pageerror', (e) => errors.push(e.message));
    await second.goto(`http://127.0.0.1:5213/?wsUrl=${encodeURIComponent(endpoint)}`);
    await second.waitForFunction(() => window.__editor?.getState().connected);
    await second.evaluate((id) => window.__editor.getState().select(id), keyboardId);
    await second.getByRole('button', { name: 'Take over keyboard', exact: true }).click();
    await second.waitForFunction((id) => window.__editor.getState().keyboardNode === id, keyboardId);
    await page.waitForFunction(() => window.__editor.getState().keyboardNode === null);
    assert.notEqual(await second.evaluate((id) => window.__editor.getState().document.nodes.find((n) => n.id === id).data.owner, keyboardId), owner);
    assert.equal(await page.locator('.piano').count(), 0);
    await page.screenshot({ path: path.resolve(webRoot, '../build/editor-midi-takeover.png') });
    await second.getByRole('button', { name: 'Release keyboard', exact: true }).click();
    await page.waitForFunction((id) => !window.__editor.getState().document.nodes.find((n) => n.id === id).data.owner, keyboardId);
    assert.equal(await second.evaluate((id) => window.__editor.getState().document.nodes.find((n) => n.id === id).name, keyboardId), 'Reloadable keys');
    await second.getByRole('button', { name: 'Enable keyboard', exact: true }).click();
    await second.waitForFunction((id) => window.__editor.getState().keyboardNode === id, keyboardId);
    const beforeReload = await second.evaluate((id) => window.__editor.getState().document.nodes.find((n) => n.id === id).data.owner, keyboardId);
    await second.reload();
    await second.waitForFunction(() => window.__editor?.getState().connected);
    await second.waitForFunction((id) => !window.__editor.getState().document.nodes.find((n) => n.id === id).data.owner, keyboardId);
    await second.evaluate((id) => window.__editor.getState().select(id), keyboardId);
    await second.getByRole('button', { name: 'Enable keyboard', exact: true }).click();
    await second.waitForFunction((id) => window.__editor.getState().keyboardNode === id, keyboardId);
    assert.notEqual(await second.evaluate((id) => window.__editor.getState().document.nodes.find((n) => n.id === id).data.owner, keyboardId), beforeReload);
    await second.evaluate(async (id) => { const s = window.__editor.getState(); await s.sendNote(id, 60, true); await s.sendNote(id, 60, false); }, keyboardId);
    assert.equal(await second.evaluate(() => window.__editor.getState().lastError), null);
    await second.close();
    await page.waitForFunction((id) => !window.__editor.getState().document.nodes.find((n) => n.id === id).data.owner, keyboardId);
    await page.getByRole('button', { name: 'Enable keyboard', exact: true }).click();
    await page.waitForFunction((id) => window.__editor.getState().keyboardNode === id, keyboardId);
    assert.equal(await page.evaluate(() => window.__editor.getState().lastError), null);
    assert.deepEqual(errors, []);
    console.log('Remote browser: native edits/reset/undo, reconnect, request IDs, subscription resync, separate page ownership, MIDI takeover/release and page reload/close recovery passed.');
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
