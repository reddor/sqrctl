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
const { FilePresetRepository } = require('./preset-repository.cjs');
const { mkdtempSync } = require('node:fs');
const webRoot = path.resolve(__dirname, '..');

(async () => {
  const engine = spawn(process.argv[2] || path.resolve(webRoot, '../build/native', process.platform === 'win32' ? 'sqrctl.exe' : 'sqrctl'), [], { windowsHide: true, stdio: ['pipe', 'pipe', 'pipe'] });
  let engineLog = ''; engine.stderr.on('data', (d) => { engineLog += d; });
  engine.on('error', (e) => { engineLog += e.message; });
  const wss = new WebSocketServer({ host: '127.0.0.1', port: 0 });
  let browser, server;
  const requests = [];
  const libraryDirectory = mkdtempSync(path.resolve(webRoot, '../build/browser-preset-library-'));
  attachSessionBridge(engine, wss, (request) => requests.push(request), new FilePresetRepository(libraryDirectory));
  try {
    await once(wss, 'listening');
    const endpoint = `ws://127.0.0.1:${wss.address().port}`;
    server = spawn(process.execPath, [path.resolve(webRoot, 'node_modules/vite/bin/vite.js'), '--port', '5213', '--strictPort'], { cwd: webRoot, windowsHide: true, stdio: 'ignore' });
    for (let i = 0; i < 60; i++) {
      const up = await new Promise((resolve) => http.get('http://127.0.0.1:5213', (r) => { r.resume(); resolve(r.statusCode === 200); }).on('error', () => resolve(false)));
      if (up) break; await new Promise((resolve) => setTimeout(resolve, 200));
    }
    browser = await chromium.launch({ headless: true, executablePath: process.env.SQRCTL_BROWSER || undefined, args: ['--autoplay-policy=no-user-gesture-required'] });
    const page = await browser.newPage();
    const errors = []; page.on('pageerror', (e) => errors.push(e.message));
    await page.goto(`http://127.0.0.1:5213/?wsUrl=${encodeURIComponent(endpoint)}`);
    await require('./activate-audio.cjs')(page);
    await page.waitForFunction(() => window.__editor?.getState().connected && window.__editor.getState().document?.nodes.some((n) => n.type === 'master'));
    assert.equal(await page.getByRole('button', { name: /^(Mute|Enable) audio output$/ }).count(), 1);
    await page.evaluate(async () => { const s = window.__editor.getState(); await s.createNode('constant', [100, 100]); const id = window.__editor.getState().selected; await s.setParameter(id, 'value', [0.5]); await s.undo(); });
    assert.equal(await page.evaluate(() => Object.keys(window.__editor.getState().document.nodes.find((n) => n.type === 'constant').parameters).length), 0);
    const before = await page.evaluate(() => window.__editor.getState().document);
    for (const socket of wss.clients) socket.close();
    await page.waitForFunction(() => !window.__editor.getState().connected);
    await page.getByRole('button', { name: 'Reconnect', exact: true }).click();
    await require('./activate-audio.cjs')(page);
    await page.waitForFunction(() => window.__editor.getState().connected);
    assert.deepEqual(await page.evaluate(() => window.__editor.getState().document), before);
    await page.evaluate(async () => { const s = window.__editor.getState(); await s.renameNode(s.document.nodes.find((n) => n.type === 'constant').id, 'After reconnect'); });
    assert.equal(await page.evaluate(() => window.__editor.getState().lastError), null);
    assert(requests.some((r) => r.method === 'relay')); // Correlation IDs are scoped to each connection.
    const count = requests.filter((r) => r.method === 'subscribe').length;
    for (const socket of wss.clients) socket.send(JSON.stringify({ v: 1, kind: 'event', event: 'resync_required' }));
    // The old connection is still ready until the browser consumes the event.
    for (let i = 0; i < 30 && requests.filter((r) => r.method === 'subscribe').length <= count; i++) await new Promise((resolve) => setTimeout(resolve, 100));
    assert.ok(requests.filter((r) => r.method === 'subscribe').length > count, `resubscribed (${count})`);
    await page.waitForFunction(() => window.__editor.getState().connected && window.__editor.getState().document.nodes.some((n) => n.name === 'After reconnect'));

    await page.evaluate(async () => { const s = window.__editor.getState(); await s.createNode('midi.input', [150, 300]); await s.renameNode(window.__editor.getState().selected, 'Reloadable keys'); });
    const keyboardId = await page.evaluate(() => window.__editor.getState().selected);
    assert(keyboardId, 'The keyboard was added after the resync completed');
    const second = await browser.newPage();
    second.on('pageerror', (e) => errors.push(e.message));
    await second.goto(`http://127.0.0.1:5213/?wsUrl=${encodeURIComponent(endpoint)}`);
    await require('./activate-audio.cjs')(second);
    await second.waitForFunction(() => window.__editor?.getState().connected);
    const positions = tab => tab.evaluate(() => Object.fromEntries(window.__editor.getState().document.nodes
      .map(n => [n.id, n.metadata['org.example.editor']?.position])));
    const original = await positions(page);
    assert.deepEqual(await positions(second), original, 'A late joiner sees the same initial positions');
    await second.evaluate(id => window.__editor.getState().persistPosition(id, [185, 345]), keyboardId);
    await page.waitForFunction(id => window.__editor.getState().document.nodes.find(n => n.id === id)
      .metadata['org.example.editor'].position[0] === 185, keyboardId);
    assert.deepEqual(await positions(page), { ...original, [keyboardId]: [185, 345] });
    await second.evaluate(id => window.__editor.getState().lockPositions([id], true), keyboardId);
    await page.locator(`[data-id="${keyboardId}"] .node-lock`).waitFor();
    await page.evaluate(id => window.__editor.getState().persistPosition(id, [0, 0]), keyboardId);
    assert.deepEqual((await positions(page))[keyboardId], [185, 345], 'A shared position lock blocks moves');
    await page.evaluate(id => window.__editor.getState().lockPositions([id], false), keyboardId);
    await second.locator(`[data-id="${keyboardId}"] .node-lock`).waitFor({ state: 'detached' });
    const beforePlaying = await page.evaluate(() => window.__editor.getState().document);
    for (const editor of [page, second]) {
      await editor.evaluate(async (id) => { const s = window.__editor.getState(); await s.sendNote(id, 60, true); await s.sendNote(id, 60, false); }, keyboardId);
      assert.equal(await editor.locator('.node-keyboard').count(), 1);
      assert.equal(await editor.evaluate(() => window.__editor.getState().lastError), null);
    }
    await second.reload();
    await require('./activate-audio.cjs')(second);
    await second.waitForFunction(() => window.__editor?.getState().connected);
    await second.evaluate(async (id) => { const s = window.__editor.getState(); await s.sendNote(id, 64, true); await s.sendNote(id, 64, false); }, keyboardId);
    await second.close();
    assert.deepEqual(await page.evaluate(() => window.__editor.getState().document), beforePlaying);
    await page.screenshot({ path: path.resolve(webRoot, '../build/editor-inline-keyboard.png') });
    assert.deepEqual(errors, []);
    await page.getByRole('button', { name: 'Presets', exact: true }).click();
    await page.locator('.preset-title').filter({ hasText: 'Level control' }).click();
    await page.getByRole('button', { name: 'Save to server', exact: true }).click();
    await page.waitForFunction(async () => (await import('/src/presets/store.ts')).usePresetLibrary.getState().entries.some((e) => e.source === 'server'));
    await page.getByLabel('Preset library', { exact: true }).selectOption('server');
    await page.getByRole('button', { name: 'Insert Level control', exact: true }).click();
    await page.waitForFunction(() => window.__editor.getState().document.nodes.some((n) => n.name === 'Level control'));
    const remoteBeforeLocal = await page.evaluate(() => window.__editor.getState().document);
    await page.evaluate(() => window.__editor.getState().connect('local'));
    await require('./activate-audio.cjs')(page);
    await page.waitForFunction(() => window.__editor.getState().connected && window.__editor.getState().transportKind === 'local');
    await page.getByRole('button', { name: 'Insert Level control', exact: true }).click();
    await page.waitForFunction(() => window.__editor.getState().document.nodes.some((n) => n.name === 'Level control'));
    assert.equal(await page.evaluate(() => window.__editor.getState().lastError), null);
    await page.locator('.preset-title').filter({ hasText: 'Level control' }).click();
    await page.getByRole('button', { name: 'Save to My presets', exact: true }).click();
    await page.waitForFunction(async () => (await import('/src/presets/store.ts')).usePresetLibrary.getState().entries.some((e) => e.source === 'personal'));
    await page.evaluate((wsUrl) => window.__editor.getState().connect('ws', { wsUrl }), endpoint);
    await require('./activate-audio.cjs')(page);
    const remoteAfterLocal = await page.evaluate(() => window.__editor.getState().document);
    assert.deepEqual(remoteAfterLocal.nodes.map((n) => ({ ...n, data: { ...n.data, owner: undefined, available: undefined } })), remoteBeforeLocal.nodes.map((n) => ({ ...n, data: { ...n.data, owner: undefined, available: undefined } })));
    assert.equal(new FilePresetRepository(libraryDirectory).request('library.list').presets.length, 1);
    const beforePersonal = remoteAfterLocal.nodes.length;
    await page.getByLabel('Preset library', { exact: true }).selectOption('personal');
    await page.getByRole('button', { name: 'Insert Level control', exact: true }).click();
    await page.waitForFunction((count) => window.__editor.getState().document.nodes.length === count + 5, beforePersonal);
    assert.deepEqual(errors, []);
    console.log('Remote browser: native editing, MIDI session recovery, persistent server presets, server-to-local insertion and personal-to-remote insertion passed.');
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
