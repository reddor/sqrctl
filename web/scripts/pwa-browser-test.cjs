// Production-only coverage: real service worker, offline WASM, and local patch storage.
const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const http = require('node:http');
const path = require('node:path');
const { once } = require('node:events');
const { chromium } = require('playwright');
const activateAudio = require('./activate-audio.cjs');
const dist = process.argv[2] ? path.resolve(process.argv[2]) : path.resolve(__dirname, '../dist');
const storageKey = 'sqrctl.recovery.v1:local';
const shape = doc => ({ nodes: doc.nodes.map(({ incarnation, ...node }) => node), connections: doc.connections, data: doc.data, transport: doc.transport });

(async () => {
  await fs.access(path.join(dist, 'sw.js'));
  let nextRelease = false;
  const server = http.createServer(async (request, response) => {
    const pathname = new URL(request.url, 'http://localhost').pathname;
    if (pathname === '/sqrctl.config.json') { response.writeHead(404); response.end(); return; }
    if (pathname === '/api/probe') { response.setHeader('Content-Type', 'application/json'); response.end('{"online":true}'); return; }
    const file = path.resolve(dist, '.' + (pathname === '/' ? '/index.html' : pathname));
    if (!file.startsWith(dist + path.sep)) { response.writeHead(403); response.end(); return; }
    try {
      let body = await fs.readFile(file);
      if (pathname === '/sw.js' && nextRelease) body = Buffer.from(body.toString().replace(/[a-f0-9]{20}/, 'test-next-release'));
      const mime = { '.html': 'text/html', '.js': 'text/javascript', '.mjs': 'text/javascript', '.wasm': 'application/wasm', '.css': 'text/css', '.svg': 'image/svg+xml', '.png': 'image/png', '.webmanifest': 'application/manifest+json' };
      response.writeHead(200, { 'Content-Type': mime[path.extname(file)] || 'application/octet-stream', 'Cache-Control': 'no-store' });
      response.end(body);
    } catch { response.writeHead(404); response.end(); }
  });
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  const url = `http://127.0.0.1:${server.address().port}`;
  const browser = await chromium.launch({ executablePath: process.env.SQRCTL_BROWSER || undefined, args: ['--autoplay-policy=no-user-gesture-required'] });
  const checks = [], errors = [];
  try {
    const context = await browser.newContext({ viewport: { width: 1440, height: 1000 } });
    await context.addInitScript(() => {
      window.__websocketAttempts = 0;
      window.WebSocket = class { constructor() { window.__websocketAttempts++; throw new Error('Unexpected WebSocket'); } };
    });
    let page = await context.newPage();
    page.on('pageerror', error => errors.push(error.message));
    await page.goto(url);
    await activateAudio(page);
    await page.waitForFunction(() => !!navigator.serviceWorker.controller);
    const updateButton = page.getByRole('button', { name: 'Reload to update' });
    assert.equal(await updateButton.count(), 0);
    const afterimage = JSON.parse(await fs.readFile(path.resolve(__dirname, '../../examples/afterimage.json'), 'utf8'));
    const initial = await page.evaluate(() => window.__editor.getState().document);
    assert.deepEqual(shape(await page.evaluate(key => JSON.parse(localStorage.getItem(key)).document, storageKey)), shape(initial));
    assert.equal(await page.evaluate(() => window.__editor.getState().playing), false);
    checks.push('first launch autosaves the initial patch without starting playback');
    assert.equal(await page.getByRole('button', { name: 'Connect to engine', exact: true }).count(), 0);
    assert.equal(await page.getByRole('button', { name: 'Mixer', exact: true }).getAttribute('aria-expanded'), 'false');
    assert.equal(await page.getByRole('region', { name: 'Global mixer', exact: true }).count(), 0);
    assert.equal(await page.evaluate(() => window.__websocketAttempts), 0);
    await page.screenshot({ path: path.resolve(process.env.SQRCTL_SCREENSHOT_DIR || path.resolve(__dirname, '../../build'), 'editor-pwa.png') });
    const cdp = await context.newCDPSession(page);
    const manifest = await cdp.send('Page.getAppManifest');
    assert.deepEqual(manifest.errors, []);
    assert.equal(JSON.parse(manifest.data).display, 'standalone');
    for (const [file, size] of [['icon-192.png', 192], ['icon-512.png', 512], ['apple-touch-icon.png', 180]]) {
      assert.deepEqual(await page.evaluate(async file => {
        const image = await createImageBitmap(await (await fetch(`/icons/${file}`)).blob());
        return [image.width, image.height];
      }, file), [size, size]);
    }
    // Playwright contexts are incognito, which disables the install UI itself.
    assert.deepEqual((await cdp.send('Page.getInstallabilityErrors')).installabilityErrors.filter(error => error.errorId !== 'in-incognito'), []);
    const cached = await page.evaluate(async () => (await (await caches.open((await caches.keys())[0])).keys()).map(request => new URL(request.url).pathname));
    for (const asset of ['/index.html', '/engine/hosts/wasm/host.mjs', '/engine/hosts/wasm/control-worker.mjs', '/engine/hosts/wasm/worklet.mjs', '/engine/build/wasm/sqrctl.mjs', '/engine/build/wasm/sqrctl.wasm']) assert(cached.includes(asset), asset);
    assert(!cached.includes('/sqrctl.config.json'));
    checks.push('installable manifest and icons; complete app and WASM release precached');

    // Leave the editor before clearing its save so pagehide cannot recreate it.
    await page.goto(`${url}/api/probe`);
    await page.evaluate(key => localStorage.removeItem(key), storageKey);
    await context.setOffline(true);
    await page.goto(url);
    await activateAudio(page);
    assert.deepEqual(shape(await page.evaluate(() => window.__editor.getState().document)), shape(initial));
    // The standalone editor starts empty. Import the playback fixture explicitly.
    assert(await page.evaluate(doc => window.__editor.getState().loadDocument(JSON.stringify(doc)), afterimage));
    const loaded = await page.evaluate(() => window.__editor.getState().document);
    assert.equal(loaded.data.title, 'Afterimage');
    assert.deepEqual(loaded.nodes.map(node => node.id).sort(), afterimage.nodes.map(node => node.id).sort());
    const byId = (a, b) => a.id.localeCompare(b.id);
    assert.deepEqual([...loaded.connections].sort(byId), [...afterimage.connections].sort(byId));
    assert.deepEqual(loaded.nodes.find(node => node.id === 'master').parameters.bpm, afterimage.nodes.find(node => node.id === 'master').parameters.bpm);
    await context.setOffline(false);
    await page.getByRole('button', { name: 'Mixer', exact: true }).click();
    await page.getByRole('region', { name: 'Global mixer', exact: true }).waitFor();
    checks.push('local mode has no remote control or WebSocket attempts; mixer starts hidden and can be opened');

    checks.push('offline startup with empty storage and import of Afterimage');

    await page.evaluate(async () => {
      const editor = window.__editor.getState();
      await editor.renameNode('master', 'Remember this patch');
    });
    const expected = shape(await page.evaluate(() => window.__editor.getState().document));
    // Reload immediately, without manually flushing or waiting for the debounce.
    await page.reload();
    await activateAudio(page);
    assert.deepEqual(shape(await page.evaluate(() => window.__editor.getState().document)), expected);
    assert.equal(await page.getByRole('button', { name: 'Restore recovery', exact: true }).count(), 0);
    assert.equal(await page.getByRole('button', { name: 'Mixer', exact: true }).getAttribute('aria-expanded'), 'false');
    checks.push('complete local patch restores automatically on immediate reload');

    await page.evaluate(async key => {
      const editor = window.__editor.getState();
      localStorage.removeItem(key);
      window.__editor.setState({ autosavedAt: null });
      const imported = JSON.parse(editor.saveDocument());
      imported.nodes.find(node => node.id === 'master').name = 'Imported patch';
      if (!await editor.loadDocument(JSON.stringify(imported))) throw new Error(window.__editor.getState().lastError);
    }, storageKey);
    assert.equal(await page.evaluate(key => JSON.parse(localStorage.getItem(key)).document.nodes.find(node => node.id === 'master').name, storageKey), 'Imported patch');
    checks.push('imported patches persist even when marked clean and no previous autosave exists');

    await context.setOffline(true);
    await page.reload();
    await activateAudio(page);
    assert.equal(await page.evaluate(() => window.__editor.getState().document.nodes.find(node => node.id === 'master').name), 'Imported patch');
    assert.equal(await page.evaluate(() => window.__websocketAttempts), 0);
    await page.getByRole('button', { name: 'Play', exact: true }).click();
    await page.waitForFunction(() => window.__editor.getState().audioPeak > 0.001);
    await page.getByRole('button', { name: 'Stop', exact: true }).click();
    await page.evaluate(() => window.__editor.getState().renameNode('master', 'Edited offline'));
    await page.reload();
    await activateAudio(page);
    assert.equal(await page.evaluate(() => window.__editor.getState().document.nodes.find(node => node.id === 'master').name), 'Edited offline');
    assert.equal(await page.evaluate(() => fetch('/api/probe').then(() => true, () => false)), false);
    checks.push('offline reload, WASM audio playback and further edits work; API requests are never served the app shell');

    await context.setOffline(false);
    const firstCache = await page.evaluate(async () => (await caches.keys())[0]);
    nextRelease = true;
    await page.evaluate(() => window.dispatchEvent(new Event('online')));
    await updateButton.waitFor();
    await page.getByRole('button', { name: 'Later', exact: true }).click();
    assert.equal(await updateButton.count(), 0);
    await page.reload();
    await activateAudio(page);
    await updateButton.waitFor();
    await page.waitForFunction(async () => !!(await navigator.serviceWorker.getRegistration()).waiting);
    assert.equal(await page.evaluate(() => window.__editor.getState().connected), true);
    assert.equal((await page.evaluate(() => caches.keys())).length, 2);
    const other = await context.newPage();
    await other.goto(url);
    await updateButton.click();
    await page.getByText('Close other SQRCTL tabs and app windows, then try again.').waitFor();
    await other.close();
    await page.evaluate(() => window.__editor.getState().renameNode('master', 'Before update'));
    await Promise.all([page.waitForEvent('load'), updateButton.click()]);
    await activateAudio(page);
    assert.equal(await updateButton.count(), 0);
    assert.equal(await page.evaluate(() => window.__editor.getState().document.nodes.find(node => node.id === 'master').name), 'Before update');
    assert.equal((await page.evaluate(() => caches.keys())).length, 1);
    const previousCache = await page.evaluate(async () => (await caches.keys())[0]);
    assert.notEqual(previousCache, firstCache);
    checks.push('a downloaded update can be deferred and applied on reload without interrupting another window or losing edits');

    nextRelease = false;
    await page.evaluate(async () => { await (await navigator.serviceWorker.ready).update(); });
    await updateButton.waitFor();
    await page.close();
    // With no controlled windows, the waiting worker activates and removes the old release.
    const worker = context.serviceWorkers().find(worker => worker.url().endsWith('/sw.js'));
    for (let i = 0; i < 100; i++) {
      const keys = await worker.evaluate(() => caches.keys()).catch(() => []);
      if (keys.length === 1 && keys[0] !== previousCache) break;
      await new Promise(resolve => setTimeout(resolve, 100));
    }
    page = await context.newPage();
    await page.goto(url);
    await activateAudio(page);
    const latestCaches = await page.evaluate(() => caches.keys());
    assert.equal(latestCaches.length, 1);
    assert.equal(latestCaches[0], firstCache);
    assert.equal(await page.evaluate(() => window.__editor.getState().document.nodes.find(node => node.id === 'master').name), 'Before update');
    checks.push('updates wait for open windows, retire the previous cache and preserve the patch');

    const stored = () => page.evaluate(key => localStorage.getItem(key), storageKey);
    const beforeOpen = await stored();
    const second = await context.newPage();
    await second.goto(url);
    await activateAudio(second);
    assert.equal(await stored(), beforeOpen);
    await page.evaluate(async () => {
      await window.__editor.getState().renameNode('master', 'Newer song');
      window.__editor.getState().flushRecovery();
    });
    const newer = await stored();
    assert.equal(JSON.parse(newer).document.nodes.find(n => n.id === 'master').name, 'Newer song');
    await second.evaluate(() => window.dispatchEvent(new Event('pagehide')));
    assert.equal(await stored(), newer);
    await second.evaluate(async () => {
      await window.__editor.getState().renameNode('master', 'Other version');
      window.__editor.getState().flushRecovery();
    });
    const overwrite = second.getByRole('button', { name: 'Use this tab', exact: true });
    await overwrite.waitFor();
    assert.equal(await stored(), newer);
    second.once('dialog', dialog => dialog.dismiss());
    await overwrite.click();
    assert.equal(await stored(), newer);
    second.once('dialog', dialog => dialog.accept());
    await overwrite.click();
    await overwrite.waitFor({ state: 'detached' });
    const chosen = await stored();
    assert.equal(JSON.parse(chosen).document.nodes.find(n => n.id === 'master').name, 'Other version');
    await second.close();
    await page.reload();
    await activateAudio(page);
    assert.equal(await page.evaluate(() => window.__editor.getState().document.nodes.find(n => n.id === 'master').name), 'Other version');
    checks.push('stale tabs cannot overwrite an autosave on exit or edit, and replacing it requires confirmation');

    const saved = await page.evaluate(() => window.__editor.getState().document);
    await page.evaluate(async key => {
      const original = Storage.prototype.setItem;
      Storage.prototype.setItem = function(name, value) { if (name === key) throw new DOMException('Storage full', 'QuotaExceededError'); return original.call(this, name, value); };
      await window.__editor.getState().renameNode('master', 'Unsaved');
      window.__editor.getState().flushRecovery();
    }, storageKey);
    assert.match(await page.evaluate(() => window.__editor.getState().recoveryError), /Autosave unavailable/);
    assert.equal(await stored(), chosen);
    assert.equal(await page.evaluate(() => window.__editor.getState().connected), true);
    await context.close();

    // A saved empty patch is a deliberate choice, not a request for the demo.
    const emptyPatch = { ...saved, data: {}, nodes: saved.nodes.filter(node => ['root', 'master', 'mixer-sum'].includes(node.id)), connections: [] };
    const existing = await browser.newContext();
    await existing.addInitScript(({ key, document }) => localStorage.setItem(key, JSON.stringify({ version: 1, savedAt: new Date().toISOString(), document })), { key: storageKey, document: emptyPatch });
    const existingPage = await existing.newPage();
    await existingPage.goto(url);
    await activateAudio(existingPage);
    assert.deepEqual(shape(await existingPage.evaluate(() => window.__editor.getState().document)), shape(emptyPatch));
    await existing.close();
    checks.push('an existing empty local patch takes precedence over the default track');

    const invalidEnginePatch = structuredClone(saved);
    invalidEnginePatch.nodes.find(node => node.id === 'master').type = 'nonexistent-node-type';
    for (const raw of ['{broken json', JSON.stringify({ version: 1, savedAt: new Date().toISOString(), document: invalidEnginePatch })]) {
      const broken = await browser.newContext();
      await broken.addInitScript(({ key, raw }) => localStorage.setItem(key, raw), { key: storageKey, raw });
      const tab = await broken.newPage();
      await tab.goto(url);
      await activateAudio(tab);
      assert.match(await tab.evaluate(() => window.__editor.getState().recoveryError), /saved patch/);
      await tab.evaluate(() => window.__editor.getState().flushRecovery());
      assert.equal(await tab.evaluate(key => localStorage.getItem(key), storageKey), raw);
      await broken.close();
    }
    checks.push('storage quota and malformed/incompatible saved patches are reported without destroying the saved data');

    const failed = await browser.newContext({ serviceWorkers: 'block' });
    await failed.addInitScript(() => {
      window.__websocketAttempts = 0;
      window.WebSocket = class { constructor() { window.__websocketAttempts++; throw new Error('Unexpected WebSocket'); } };
    });
    await failed.route('**/engine/hosts/wasm/host.mjs', route => route.abort());
    const failedPage = await failed.newPage();
    await failedPage.goto(url);
    await failedPage.waitForFunction(() => window.__editor?.getState().connectionStatus === 'error');
    assert.equal(await failedPage.evaluate(() => window.__websocketAttempts), 0);
    assert.equal(await failedPage.getByRole('button', { name: 'Connect to engine', exact: true }).count(), 0);
    await failed.unroute('**/engine/hosts/wasm/host.mjs');
    await failed.close();
    checks.push('a local engine failure never falls back to WebSocket');
    assert.deepEqual(errors, []);
    console.log(JSON.stringify({ status: 'passed', checks }, null, 2));
  } finally { await browser.close(); server.closeAllConnections(); await new Promise(resolve => server.close(resolve)); }
})().catch(error => { console.error(error); process.exitCode = 1; });
