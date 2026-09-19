// Audio activation with the browser's real autoplay restriction enabled.
const { spawn } = require('node:child_process');
const { once } = require('node:events');
const path = require('node:path');
const assert = require('node:assert/strict');
const { chromium } = require('playwright');
const { WebSocketServer } = require('ws');

(async () => {
  const root = path.resolve(__dirname, '../..');
  let browser, server, liveServer;
  try {
    const url = process.env.SQRCTL_TEST_URL || 'http://127.0.0.1:5215';
    if (!process.env.SQRCTL_TEST_URL) {
      server = spawn(process.execPath, [path.join(root, 'web/node_modules/vite/bin/vite.js'), '--port', '5215', '--strictPort'], { cwd: path.join(root, 'web'), windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'] });
      await new Promise((resolve, reject) => {
        const timer = setTimeout(() => reject(new Error('Vite startup timeout')), 15000);
        server.on('error', reject);
        server.stdout.on('data', data => { if (String(data).includes('5215')) { clearTimeout(timer); resolve(); } });
      });
    }
    browser = await chromium.launch({ headless: true, executablePath: process.env.SQRCTL_BROWSER || undefined, args: ['--autoplay-policy=user-gesture-required'] });
    const page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
    const errors = []; page.on('pageerror', error => errors.push(error.message));
    await page.addInitScript(() => {
      const Audio = window.AudioContext;
      window.__audioContexts = [];
      window.__resumeGestures = [];
      window.AudioContext = class extends Audio {
        constructor(...args) { super(...args); window.__audioContexts.push(this); }
        resume() {
          window.__resumeGestures.push(navigator.userActivation.isActive);
          if (window.__rejectAudio) { window.__rejectAudio = false; return Promise.reject(new Error('Test activation failure')); }
          return super.resume();
        }
      };
    });
    await require('./seed-local-patch.cjs')(page);
    await page.goto(url);
    await page.waitForFunction(() => window.__editor?.getState().connected);
    const dialog = page.getByRole('dialog', { name: 'Enable audio', exact: true });
    await dialog.waitFor();
    assert.equal(await page.evaluate(() => window.__audioContexts.at(-1).state), 'suspended');
    assert.equal(await page.evaluate(() => window.__editor.getState().audible), false);
    const before = await page.evaluate(() => window.__editor.getState().document);
    await page.screenshot({ path: path.join(root, 'build/audio-activation.png') });
    await page.evaluate(() => { window.__rejectAudio = true; });
    await dialog.getByRole('button', { name: 'Enable audio', exact: true }).click();
    await dialog.getByRole('alert').filter({ hasText: 'Test activation failure' }).waitFor();
    assert.equal(await page.evaluate(() => window.__editor.getState().audioActivated), false);
    await dialog.getByRole('button', { name: 'Enable audio', exact: true }).click();
    await dialog.waitFor({ state: 'detached' });
    assert.equal(await page.evaluate(() => window.__audioContexts.at(-1).state), 'running');
    assert.equal(await page.evaluate(() => window.__editor.getState().audible), true);
    assert.equal(await page.evaluate(() => window.__editor.getState().playing), false);
    assert.deepEqual(await page.evaluate(() => window.__editor.getState().document), before);
    assert(await page.evaluate(() => window.__resumeGestures.every(Boolean)), 'Audio resume must run inside the click gesture');
    await page.getByTitle('Toggle audible output').click();
    assert.equal(await dialog.count(), 0, 'Muting must not reopen activation');
    assert.equal(await page.evaluate(() => window.__editor.getState().audible), false);

    await page.reload();
    await dialog.waitFor();
    assert.equal(await page.evaluate(() => window.__audioContexts.at(-1).state), 'suspended');
    await require('./activate-audio.cjs')(page);
    await page.evaluate(() => window.__editor.getState().reconnect());
    await dialog.waitFor();
    await require('./activate-audio.cjs')(page);

    // A live server has no browser audio engine and must not show the overlay.
    const live = await page.evaluate(() => {
      const s = window.__editor.getState();
      return { types: [...s.types.values()], snapshot: s.document, status: s.engineStatus };
    });
    const count = await page.evaluate(() => window.__audioContexts.length);
    liveServer = new WebSocketServer({ host: '127.0.0.1', port: 0 });
    await once(liveServer, 'listening');
    const endpoint = `ws://127.0.0.1:${liveServer.address().port}`;
    liveServer.on('connection', ws => ws.on('message', raw => {
      const request = JSON.parse(String(raw));
      const result = request.method === 'hello' ? { audio: { live: true } }
        : request.method === 'subscribe' ? { subscriptionId: 'test' } : live[request.method] || {};
      ws.send(JSON.stringify({ v: 1, kind: 'response', requestId: request.requestId, ok: true, result }));
    }));
    await page.evaluate(wsUrl => window.__editor.getState().connect('ws', { wsUrl }), endpoint);
    assert.equal(await page.evaluate(() => window.__editor.getState().localAudio), false);
    assert.equal(await page.evaluate(() => window.__audioContexts.length), count);
    assert.equal(await dialog.count(), 0);
    assert.deepEqual(errors, []);
    console.log('Audio activation: suspended startup, click/resume/unmute, retry, mute, reload, reconnect, and live-server bypass passed.');
  } finally {
    await browser?.close();
    if (liveServer) { for (const socket of liveServer.clients) socket.terminate(); await new Promise(resolve => liveServer.close(resolve)); }
    if (server && server.exitCode === null) { server.kill(); await once(server, 'exit'); }
  }
})().catch(error => { console.error(error); process.exitCode = 1; });
