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
    const launch = policy => chromium.launch({ headless: true, executablePath: process.env.SQRCTL_BROWSER || undefined, args: ['--autoplay-policy=' + policy] });
    const openEditor = async page => {
      // Playwright evaluations can grant user activation. Wait passively until
      // the initial resume has settled or the browser has left it pending.
      await page.addInitScript(() => {
        const timer = setInterval(() => {
          if (window.__editor?.getState().connected) {
            clearInterval(timer);
            console.log('audio startup complete');
          }
        }, 20);
      });
      const ready = page.waitForEvent('console', message => message.text() === 'audio startup complete');
      await page.goto(url);
      await ready;
    };
    browser = await launch('no-user-gesture-required');
    const allowed = await browser.newPage();
    await require('./seed-local-patch.cjs')(allowed);
    await allowed.addInitScript(() => {
      window.__audioPrompts = 0;
      const show = HTMLDialogElement.prototype.showModal;
      HTMLDialogElement.prototype.showModal = function () {
        if (this.classList.contains('audio-activation')) ++window.__audioPrompts;
        return show.call(this);
      };
    });
    await openEditor(allowed);
    assert.deepEqual(await allowed.evaluate(() => {
      const { audioActivated, audible, playing } = window.__editor.getState();
      return [audioActivated, audible, playing, window.__audioPrompts];
    }), [true, true, false, 0]);
    await browser.close();

    browser = await launch('document-user-activation-required');
    const page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
    const errors = []; page.on('pageerror', error => errors.push(error.message));
    await page.addInitScript(() => {
      const Audio = window.AudioContext;
      Object.defineProperty(navigator, 'audioSession', { configurable: true, value: { type: 'auto' } });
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
    await openEditor(page);
    const dialog = page.getByRole('dialog', { name: 'Enable audio', exact: true });
    await dialog.waitFor();
    assert.equal(await page.evaluate(() => window.__audioContexts.at(-1).state), 'suspended');
    assert.equal(await page.evaluate(() => navigator.audioSession.type), 'auto');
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
    assert.deepEqual(await page.evaluate(() => window.__resumeGestures), [false, true, true]);
    assert.equal(await page.evaluate(() => navigator.audioSession.type), 'playback');

    // Simulate iOS backgrounding with a real suspended AudioContext. Returning
    // should restore its clock without sending a transport Play command.
    await page.evaluate(async () => {
      Object.defineProperty(document, 'hidden', { configurable: true, value: true });
      await window.__audioContexts.at(-1).suspend();
      document.dispatchEvent(new Event('visibilitychange'));
    });
    assert.equal(await page.evaluate(() => window.__resumeGestures.length), 3);
    await page.evaluate(() => {
      delete document.hidden;
      document.dispatchEvent(new Event('visibilitychange'));
    });
    await page.waitForFunction(() => window.__audioContexts.at(-1).state === 'running');
    assert.equal(await page.evaluate(() => window.__editor.getState().playing), false);
    assert.equal(await page.evaluate(() => window.__resumeGestures.length), 4);

    // WebKit can also report "interrupted" on page restoration. Start well
    // into the song so a restart at beat zero cannot pass the progress check.
    await page.evaluate(() => window.__editor.getState().seek(64));
    await page.waitForFunction(() => window.__editor.getState().engineStatus.beat === 64);
    await page.evaluate(() => window.__editor.getState().play());
    await page.waitForFunction(() => window.__editor.getState().engineStatus.beat > 64);
    const interrupted = await page.evaluate(async () => {
      const context = window.__audioContexts.at(-1);
      await context.suspend();
      const beat = window.__editor.getState().engineStatus.beat;
      const resumes = window.__resumeGestures.length;
      Object.defineProperty(context, 'state', { configurable: true, value: 'interrupted' });
      window.dispatchEvent(new PageTransitionEvent('pageshow', { persisted: true }));
      return { beat, resumes };
    });
    await page.waitForFunction(count => window.__resumeGestures.length === count + 1, interrupted.resumes);
    await page.evaluate(() => { delete window.__audioContexts.at(-1).state; });
    await page.waitForFunction(beat => window.__editor.getState().engineStatus.beat > beat + 0.5, interrupted.beat, { timeout: 5000 });
    await page.evaluate(() => window.__editor.getState().stop());
    await page.getByTitle('Toggle audible output').click();
    assert.equal(await dialog.count(), 0, 'Muting must not reopen activation');
    assert.equal(await page.evaluate(() => window.__editor.getState().audible), false);
    assert.equal(await page.evaluate(() => navigator.audioSession.type), 'auto');
    await page.evaluate(async () => {
      await window.__audioContexts.at(-1).suspend();
      document.dispatchEvent(new Event('visibilitychange'));
    });
    assert.equal(await page.evaluate(() => window.__audioContexts.at(-1).state), 'suspended');
    // A browser exposing a read-only session must still be able to play.
    await page.evaluate(() => { Object.freeze(navigator.audioSession); });
    await page.getByTitle('Toggle audible output').click();
    await page.waitForFunction(() => window.__editor.getState().audible);
    assert.equal(await page.evaluate(() => window.__audioContexts.at(-1).state), 'running');

    await page.reload();
    await require('./activate-audio.cjs')(page);
    await page.evaluate(() => window.__editor.getState().reconnect());
    assert.equal(await dialog.count(), 0, 'An unlocked page can reconnect without a second click');
    assert.equal(await page.evaluate(() => window.__editor.getState().audible), true);
    assert.equal(await page.evaluate(() => navigator.audioSession.type), 'playback');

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
    assert.equal(await page.evaluate(() => navigator.audioSession.type), 'auto');
    assert.equal(await page.evaluate(() => window.__audioContexts.length), count);
    assert.equal(await dialog.count(), 0);
    assert.deepEqual(errors, []);
    console.log('Audio activation, playback session, interruption recovery, mute, reload, reconnect and live-server bypass passed.');
  } finally {
    await browser?.close();
    if (liveServer) { for (const socket of liveServer.clients) socket.terminate(); await new Promise(resolve => liveServer.close(resolve)); }
    if (server && server.exitCode === null) { server.kill(); await once(server, 'exit'); }
  }
})().catch(error => { console.error(error); process.exitCode = 1; });
