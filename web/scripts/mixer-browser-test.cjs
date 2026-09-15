const { spawn } = require('node:child_process');
const path = require('node:path');
const fs = require('node:fs/promises');
const http = require('node:http');
const assert = require('node:assert/strict');
const { chromium } = require('playwright');
const root = path.resolve(__dirname, '../..'), native = process.argv[2];
const port = native ? 5226 : 5225, url = `http://127.0.0.1:${port}`;
const node = (id, type, parent = 'root', parameters = {}, name = '', data = {}, position = [0, 0]) => ({ op: 'node.create', id, type, parent, parameters, name, data, metadata: { 'org.example.editor': { position } } });
const wire = (id, from, to, input = 'in', output = 'out') => ({ op: 'connect', id, from, to, input, output });
const setRange = (locator, value) => locator.evaluate((input, next) => {
  Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set.call(input, next);
  input.dispatchEvent(new Event('input', { bubbles: true }));
  input.dispatchEvent(new Event('change', { bubbles: true }));
}, String(value));
(async () => {
  let browser, page, log = '';
  const server = native ? spawn(native, ['--port', String(port), '--webroot', path.join(root, 'build/native/web'), '--live'], { windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'] })
    : spawn(process.execPath, [path.join(root, 'web/node_modules/vite/bin/vite.js'), '--port', String(port), '--strictPort'], { cwd: path.join(root, 'web'), windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'] });
  server.stdout.on('data', (data) => { log += data; }); server.stderr.on('data', (data) => { log += data; });
  try {
    for (let i = 0; i < 80; i++) {
      if (await new Promise((resolve) => http.get(url, (res) => { res.resume(); resolve(res.statusCode === 200); }).on('error', () => resolve(false)))) break;
      await new Promise((resolve) => setTimeout(resolve, 250));
    }
    browser = await chromium.launch({ headless: true, executablePath: process.env.SQRCTL_BROWSER || undefined, args: ['--autoplay-policy=no-user-gesture-required'] });
    page = await browser.newPage({ viewport: { width: 1600, height: 1080 } });
    const errors = []; page.on('pageerror', (e) => errors.push(e.message));
    await page.goto(url); await require('./activate-audio.cjs')(page);
    await page.waitForFunction(() => window.__editor?.getState().connected, null, { timeout: 45000 });
    const file = path.join(root, 'build/mixer-browser-example.json');
    await fs.writeFile(file, JSON.stringify({ operations: [
      { op: 'disconnect', id: 'mixer-master' }, node('silencer', 'gain', 'root', { gain: [0] }, 'Silent test output', {}, [850, 0]),
      wire('sum-chain', 'mixer-sum', 'silencer'), wire('master-chain', 'silencer', 'master', 'audio'),
      node('bass-group', 'group', 'root', {}, 'Bass', {}, [0, 0]),
      node('bass-osc', 'oscillator', 'bass-group', { frequency: [110, 110], amplitude: [.4, .2] }, 'Bass source', {}, [0, 0]),
      node('bass', 'mixer.channel', 'bass-group', {}, '', {}, [480, 0]), wire('bass-wire', 'bass-osc', 'bass'),
      node('lead-group', 'group', 'root', {}, 'Lead', {}, [0, 160]),
      node('lead-osc', 'oscillator', 'lead-group', { frequency: [330, 440], amplitude: [.15, .25] }, 'Lead source'),
      node('lead', 'mixer.channel', 'lead-group', {}, '', {}, [480, 0]), wire('lead-wire', 'lead-osc', 'lead'),
      node('reverb', 'mixer.channel', 'root', {}, 'Reverb', {}, [430, 150]),
    ] }));
    await page.locator('.toolbar input[type=file]').setInputFiles(file);
    const panel = page.getByRole('region', { name: 'Global mixer', exact: true });
    const bass = page.locator('[data-mixer-id="bass"]'), lead = page.locator('[data-mixer-id="lead"]');
    await bass.getByRole('button', { name: 'Bass', exact: true }).waitFor();
    assert.ok((await bass.boundingBox()).width <= 90, 'Compact DAW channel strip');
    await page.waitForFunction(() => Number(document.querySelector('[data-mixer-id="bass"] [aria-label="Left output level"]')?.getAttribute('aria-valuenow')) > -20);
    const levels = await bass.getByRole('meter').evaluateAll((meters) => meters.map((m) => Number(m.getAttribute('aria-valuenow'))));
    assert.ok(levels[0] > levels[1] + 4, 'Independent left/right RMS meters');
    await bass.getByRole('button', { name: 'Solo channel' }).click();
    await page.waitForFunction(() => Number(document.querySelector('[data-mixer-id="lead"] [aria-label="Left output level"]')?.getAttribute('aria-valuenow')) === -60);
    await bass.getByRole('button', { name: 'Solo channel' }).click();
    await bass.getByRole('button', { name: 'Mute channel' }).click();
    await page.waitForFunction(() => Number(document.querySelector('[data-mixer-id="bass"] [aria-label="Left output level"]')?.getAttribute('aria-valuenow')) === -60);
    assert.ok(await bass.locator('.mixer-input-light').evaluate((e) => e.classList.contains('active')));
    await bass.getByRole('button', { name: 'Mute channel' }).click();
    await bass.getByLabel('Channel level', { exact: true }).press('End');
    await bass.getByRole('button', { name: 'Clear clipping indicator', pressed: true }).waitFor();
    await setRange(bass.getByLabel('Channel level', { exact: true }), 0);
    await page.waitForTimeout(180);
    await bass.getByRole('button', { name: 'Clear clipping indicator' }).click();
    assert.equal(await bass.getByRole('button', { name: 'Clear clipping indicator' }).getAttribute('aria-pressed'), 'false');
    await bass.locator('.mixer-sends > summary').click();
    const sends = page.getByRole('dialog', { name: 'Bass sends', exact: true });
    await sends.getByLabel('Add send', { exact: true }).selectOption('reverb');
    await sends.getByLabel('Send tap', { exact: true }).waitFor();
    await sends.getByLabel('Send tap', { exact: true }).selectOption('pre');
    await setRange(sends.locator('.mixer-send').getByLabel('Channel level', { exact: true }), -6);
    await page.waitForFunction(() => Number(document.querySelector('[data-mixer-id="reverb"] [aria-label="Left output level"]')?.getAttribute('aria-valuenow')) > -35);
    await bass.getByRole('button', { name: 'Bass', exact: true }).click();
    await page.waitForFunction(() => window.__editor.getState().currentGroup === 'bass-group');
    await page.getByRole('button', { name: /fit view/i }).click();
    const copy = await page.evaluate(async () => {
      const state = window.__editor.getState(); state.copySelection(['bass-group']);
      await state.pasteSelection([0, 320], 'root');
      const doc = window.__editor.getState().document;
      const group = doc.nodes.find((n) => n.type === 'group' && n.id !== 'bass-group' && n.name === 'Bass');
      const channel = doc.nodes.find((n) => n.type === 'mixer.channel' && n.parent === group.id);
      const send = doc.nodes.find((n) => n.type === 'mixer.sendto' && n.parent === group.id);
      await window.__editor.getState().renameNode(group.id, 'Bass double');
      return { channel: channel.id, sendTarget: send.data.target, group: group.id };
    });
    assert.notEqual(copy.channel, 'bass'); assert.equal(copy.sendTarget, 'reverb');
    const copied = page.locator(`[data-mixer-id="${copy.channel}"]`);
    await copied.getByRole('button', { name: 'Bass double', exact: true }).waitFor();
    await copied.getByRole('button', { name: 'Mute channel' }).click();
    assert.equal(await bass.getByRole('button', { name: 'Mute channel' }).getAttribute('aria-pressed'), 'false');
    await page.screenshot({ path: path.join(root, `build/mixer-${native ? 'native' : 'wasm'}.png`) });
    await panel.screenshot({ path: path.join(root, `build/mixer-panel-${native ? 'native' : 'wasm'}.png`) });
    await panel.getByLabel('Find mixer channel', { exact: true }).fill('double');
    assert.equal(await panel.locator('.mixer-tracks .mixer-strip').count(), 1);
    await panel.getByLabel('Find mixer channel', { exact: true }).fill('');
    await page.evaluate(async () => { await window.__editor.getState().deleteNode('reverb'); });
    await page.waitForFunction(() => window.__editor.getState().document.nodes.filter((n) => n.type === 'mixer.sendto').every((n) => n.data.target === ''));
    await page.getByRole('button', { name: /Undo/ }).click();
    await page.waitForFunction(() => window.__editor.getState().document.nodes.some((n) => n.id === 'reverb'));
    await panel.getByRole('button', { name: /Mixer \d/ }).click();
    assert.equal(await panel.locator('.mixer-console').count(), 0);
    await panel.getByRole('button', { name: /Mixer \d/ }).click();
    await bass.getByRole('meter').first().waitFor();
    assert.deepEqual(errors, []);
    assert.equal(await page.evaluate(() => window.__editor.getState().lastError), null);
    console.log(`PASS ${native ? 'native WebSocket' : 'WASM'} global mixer: stereo RMS, mute/solo, clip hold/reset, faders, sends, group duplication/naming, destination deletion/undo, filtering, and collapse`);
  } catch (error) {
    console.error(log);
    if (page) { console.error(await page.evaluate(() => ({ error: window.__editor?.getState().lastError, connected: window.__editor?.getState().connected }))); await page.screenshot({ path: path.join(root, 'build/mixer-failure.png') }); }
    throw error;
  } finally { if (browser) await browser.close(); server.kill(); }
})().catch((error) => { console.error(error); process.exitCode = 1; });
