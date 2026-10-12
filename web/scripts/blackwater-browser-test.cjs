// Verify the complete song in the browser renderer, including both drops.
const { spawn } = require('node:child_process');
const fs = require('node:fs');
const path = require('node:path');
const http = require('node:http');
const assert = require('node:assert/strict');
const { chromium } = require('playwright');
const root = path.resolve(__dirname, '../..'), url = 'http://127.0.0.1:5248';
(async () => {
  let browser, log = '';
  const server = spawn(process.execPath, [path.join(root, 'web/node_modules/vite/bin/vite.js'), '--port', '5248', '--strictPort'], { cwd: path.join(root, 'web'), windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'] });
  server.stdout.on('data', d => log += d); server.stderr.on('data', d => log += d);
  try {
    let ready = false;
    for (let i = 0; i < 80; i++) {
      ready = await new Promise(resolve => http.get(url, r => { r.resume(); resolve(r.statusCode === 200); }).on('error', () => resolve(false)));
      if (ready) break; await new Promise(resolve => setTimeout(resolve, 200));
    }
    assert(ready, log);
    browser = await chromium.launch({ headless: true, executablePath: process.env.SQRCTL_BROWSER || undefined });
    const page = await browser.newPage({ viewport: { width: 1800, height: 1200 } }), errors = [];
    page.on('pageerror', e => errors.push(e.message));
    await require('./seed-local-patch.cjs')(page); await page.goto(url); await require('./activate-audio.cjs')(page);
    const song = JSON.parse(fs.readFileSync(path.join(root, 'examples/blackwater-array.json'), 'utf8'));
    assert(await page.evaluate(json => window.__editor.getState().loadDocument(json), JSON.stringify(song)));
    assert.equal(await page.evaluate(() => window.__editor.getState().document.nodes.filter(n => n.type === 'sequencer').length), 14);
    assert.equal(await page.evaluate(() => window.__editor.getState().document.nodes.filter(n => n.type === 'automation').length), 10);
    await page.getByRole('button', { name: 'Arrange', exact: true }).click();
    const output = song.connections.find(e => e.to === 'master' && e.input === 'audio').id;
    for (const beat of [0, 96, 224, 320, 448]) {
      await page.evaluate(async beat => { const s = window.__editor.getState(); await s.stop(); await s.seek(beat); await s.play(); }, beat);
      await page.waitForFunction(async edge => {
        const read = await window.__editor.getState().readConnections([edge], '');
        return read.edges?.[0]?.ready && read.edges[0].peak > .0001;
      }, output, { timeout: 15000 });
      assert.equal(await page.evaluate(() => window.__editor.getState().lastError), null);
    }
    await page.evaluate(async () => { const s = window.__editor.getState(); await s.stop(); await s.seek(0); });
    await page.screenshot({ path: path.join(root, 'build/blackwater-array-arrange.png') });
    const saved = await page.evaluate(() => window.__editor.getState().saveDocument());
    assert(await page.evaluate(json => window.__editor.getState().loadDocument(json), saved));
    assert.equal(await page.evaluate(() => window.__editor.getState().document.nodes.length), song.nodes.length);
    assert.deepEqual(errors, []);
    console.log('Blackwater Array: 14 parts / 10 automation lanes loaded, five sections audibly rendered in WASM, and save/load passed.');
  } finally { if (browser) await browser.close(); server.kill(); }
})().catch(error => { console.error(error); process.exitCode = 1; });
