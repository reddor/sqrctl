const { spawn } = require('node:child_process');
const path = require('node:path');
const fs = require('node:fs/promises');
const http = require('node:http');
const assert = require('node:assert/strict');
const { chromium } = require('playwright');
const root = path.resolve(__dirname, '../..'), native = process.argv[2];
const port = native ? 5214 : 5213, url = `http://127.0.0.1:${port}`;
const create = (id, type, x, y, parameters = {}, data = {}) => ({ op: 'node.create', id, type, parameters, data, metadata: { 'org.example.editor': { position: [x, y] } } });
const wire = (id, from, to, input = 'in') => ({ op: 'connect', id, from, output: 'out', to, input });
const selectWire = async (page, id) => { const box = await page.locator(`[data-id="${id}"] .connection-wire > circle`).boundingBox(); await page.mouse.click(box.x + box.width / 2, box.y + box.height / 2); };
(async () => {
  let browser, page, log = '';
  const artifacts = await fs.mkdtemp(path.join(root, 'build/connection-inspector-browser-'));
  const server = native ? spawn(native, ['--port', String(port), '--webroot', path.join(root, 'web/dist'), '--live'], { windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'] })
    : spawn(process.execPath, [path.join(root, 'web/node_modules/vite/bin/vite.js'), '--port', String(port), '--strictPort'], { cwd: path.join(root, 'web'), windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'] });
  server.stdout.on('data', (data) => { log += data; }); server.stderr.on('data', (data) => { log += data; });
  try {
    for (let i = 0; i < 80; i++) {
      if (await new Promise((resolve) => http.get(url, (res) => { res.resume(); resolve(res.statusCode === 200); }).on('error', () => resolve(false)))) break;
      await new Promise((resolve) => setTimeout(resolve, 250));
    }
    browser = await chromium.launch({ headless: true, executablePath: process.env.SQRCTL_BROWSER || undefined, args: ['--autoplay-policy=no-user-gesture-required'] });
    page = await browser.newPage({ viewport: { width: 1600, height: 1000 } });
    const errors = []; page.on('pageerror', (e) => errors.push(e.message));
    await require('./seed-local-patch.cjs')(page);
    await page.goto(url);
    await require('./activate-audio.cjs')(page);
    await page.waitForFunction(() => window.__editor?.getState().connected, null, { timeout: 45000 });
    const file = path.join(artifacts, 'example.json');
    await fs.writeFile(file, JSON.stringify({ operations: [
      create('osc', 'oscillator', 0, 0, { frequency: [440, 440], amplitude: [.2, .1] }),
      create('silence', 'gain', 520, 0, { gain: [0] }), create('out', 'audio.output', 1000, 0),
      create('dc', 'constant', 0, 400, { value: [.375] }), create('zero', 'multiply', 520, 400, { b: [0] }),
      wire('tone', 'osc', 'silence'), wire('output', 'silence', 'out'), wire('control', 'dc', 'zero', 'a'), wire('mute', 'zero', 'silence', 'gain'),
      create('seq', 'sequencer', 0, 750, {}, { notes: [60, -1], beatsPerStep: .25, loop: true }),
      create('chord', 'midi.chord', 260, 750, {}, { intervals: [0, 4, 7] }),
      create('up', 'midi.transpose', 520, 750, {}, { semitones: 12 }), create('midi-out', 'midi.output', 1000, 750),
      wire('notes', 'seq', 'chord'), wire('chorded', 'chord', 'up'), wire('transposed', 'up', 'midi-out')
    ] }));
    page.once('dialog', dialog => dialog.accept());
    await page.getByLabel('Open project file').setInputFiles(file);
    await page.waitForSelector('[data-id="osc"]');
    await page.getByRole('button', { name: /fit view/i }).click();
    await page.getByRole('button', { name: 'Play', exact: true }).click();
    await page.locator('[data-id="tone"] [data-active="true"]').waitFor();
    await selectWire(page, 'tone');
    const panel = page.getByLabel('Connection inspector');
    await panel.getByText(/≈ 4[34]\d/).waitFor();
    assert.equal(await panel.locator('.connection-scope .curve-line').count(), 2);
    const verticalRange = (d) => {
      const ys = [...d.matchAll(/[ML][\d.]+ ([\d.]+)/g)].map((match) => Number(match[1]));
      return Math.max(...ys) - Math.min(...ys);
    };
    const small = verticalRange(await panel.locator('.connection-scope .curve-line').first().getAttribute('d'));
    assert(small > 34 && small < 38, `0.2 signal should occupy 20% of the +/-1 plot, got ${small}`);
    for (const window of ['5', '20', '50', '100']) {
      assert.equal(await panel.getByLabel('Scope time window').isEnabled(), true);
      await panel.getByLabel('Scope time window').selectOption(window);
      await panel.locator('.scope-caption span').filter({ hasText: new RegExp(`^${window} ms$`) }).waitFor();
      await panel.getByText(/≈ 4[34]\d/).waitFor();
    }
    await panel.getByRole('button', { name: 'Freeze', exact: true }).click();
    const frozen = await panel.locator('.connection-scope .curve-line').first().getAttribute('d');
    await page.waitForTimeout(240);
    assert.equal(await panel.locator('.connection-scope .curve-line').first().getAttribute('d'), frozen);
    await panel.getByLabel('Scope time window').selectOption('5');
    const plot = panel.getByRole('img', { name: 'Live connection waveform' });
    const revision = await page.evaluate(() => window.__editor.getState().document.revision);
    await plot.hover();
    const scroll = await panel.evaluate(el => el.closest('.properties').scrollTop);
    await page.mouse.wheel(0, -480);
    await panel.getByLabel('Waveform amplitude range').filter({ hasText: 'Amplitude ±0.25' }).waitFor();
    const magnified = verticalRange(await plot.locator('.curve-line').first().getAttribute('d'));
    assert(magnified > 140 && magnified < 146, `Zoom should magnify the quiet trace, got ${magnified}`);
    const right = verticalRange(await plot.locator('.curve-line').nth(1).getAttribute('d'));
    assert(right > 70 && right < 74, 'Stereo traces use the same scale');
    assert.equal(await panel.evaluate(el => el.closest('.properties').scrollTop), scroll, 'Wheel zoom must not scroll the inspector');
    assert(Math.abs(Number(await panel.locator('.scope-values dd').first().textContent()) - .2) < .001, 'Peak meter retains the actual signal level');
    assert.equal(await page.evaluate(() => window.__editor.getState().document.revision), revision);
    await page.screenshot({ path: path.join(artifacts, 'scope-5ms-zoom.png') });
    await panel.getByRole('button', { name: 'Spectrum', exact: true }).click();
    assert.equal(await panel.getByRole('group', { name: 'Waveform amplitude zoom' }).count(), 0);
    await panel.getByRole('button', { name: 'Waveform', exact: true }).click();
    await plot.hover();
    await page.mouse.wheel(0, 960);
    await panel.getByLabel('Waveform amplitude range').filter({ hasText: 'Amplitude ±4' }).waitFor();
    const reduced = verticalRange(await plot.locator('.curve-line').first().getAttribute('d'));
    assert(reduced > 8 && reduced < 10);
    await panel.getByRole('button', { name: 'Reset waveform zoom', exact: true }).click();
    await panel.getByLabel('Waveform amplitude range').filter({ hasText: /^Amplitude ±1$/ }).waitFor();
    await panel.getByRole('button', { name: 'Resume', exact: true }).click();
    await panel.getByLabel('Stabilize').uncheck();
    await panel.getByText('Free running', { exact: true }).waitFor();
    await panel.getByLabel('Stabilize').check();
    await panel.getByText(/≈ 4[34]\d/).waitFor();
    await page.screenshot({ path: path.join(artifacts, 'scope.png') });
    await panel.getByRole('button', { name: 'Spectrum', exact: true }).click();
    await panel.getByRole('img', { name: 'Connection frequency spectrum' }).waitFor();
    assert.equal(await panel.locator('.connection-spectrum .curve-line').count(), 2);
    assert(!await panel.locator('.connection-spectrum .curve-line').first().getAttribute('d').then(d => d.includes('NaN')));
    await panel.getByRole('button', { name: 'Freeze', exact: true }).click();
    const fft = await panel.locator('.connection-spectrum .curve-line').first().getAttribute('d');
    await page.waitForTimeout(240);
    assert.equal(await panel.locator('.connection-spectrum .curve-line').first().getAttribute('d'), fft);
    await page.screenshot({ path: path.join(artifacts, 'spectrum.png') });
    await panel.getByRole('button', { name: 'Resume', exact: true }).click();

    await selectWire(page, 'control');
    await panel.getByText('Steady value / DC', { exact: true }).waitFor();
    await panel.locator('dd').filter({ hasText: /^0\.375$/ }).first().waitFor();
    await page.evaluate(async () => window.__editor.getState().setParameter('dc', 'value', [2]));
    await panel.getByRole('img', { name: 'Display clipped at ±1', exact: true }).waitFor();
    await page.waitForFunction(() => {
      const path = document.querySelector('.connection-scope .curve-line')?.getAttribute('d') ?? '';
      return path && [...path.matchAll(/[ML][\d.]+ ([\d.]+)/g)].every((match) => Number(match[1]) === 20);
    });
    const clipped = await panel.locator('.connection-scope .curve-line').first().getAttribute('d');
    assert([...clipped.matchAll(/[ML][\d.]+ ([\d.]+)/g)].every((match) => Number(match[1]) === 20));
    await panel.getByRole('img', { name: 'Live connection waveform' }).hover();
    await page.mouse.wheel(0, 480);
    await panel.getByLabel('Waveform amplitude range').filter({ hasText: 'Amplitude ±4' }).waitFor();
    assert.equal(await panel.getByRole('img', { name: /^Display clipped/ }).count(), 0, 'Zooming out reveals an over-range signal');
    const loud = await panel.locator('.connection-scope .curve-line').first().getAttribute('d');
    assert([...loud.matchAll(/[ML][\d.]+ ([\d.]+)/g)].every(match => Number(match[1]) === 65));
    await panel.getByRole('img', { name: 'Live connection waveform' }).dblclick();
    await panel.getByRole('img', { name: 'Display clipped at ±1', exact: true }).waitFor();
    await selectWire(page, 'transposed');
    await panel.getByText(/Note on · G5/).waitFor();
    for (const note of [72, 76, 79]) await panel.locator(`.waterfall-note[data-note="${note}"]`).first().waitFor();
    await page.waitForTimeout(1100);
    await panel.getByRole('button', { name: 'Freeze', exact: true }).click();
    const waterfall = await panel.getByRole('img', { name: 'MIDI note waterfall' }).innerHTML();
    await page.waitForTimeout(240);
    assert.equal(await panel.getByRole('img', { name: 'MIDI note waterfall' }).innerHTML(), waterfall);
    await page.screenshot({ path: path.join(artifacts, 'waterfall.png') });
    await panel.getByRole('button', { name: 'Resume', exact: true }).click();
    await page.getByRole('button', { name: 'Stop', exact: true }).click();
    await page.waitForFunction(() => document.querySelector('[data-id="transposed"] .connection-wire')?.getAttribute('data-active') === 'false', null, { timeout: 3000 });
    assert.equal(await page.locator('[data-id="transposed"] [data-active="true"]').count(), 0);
    // Oscillators continue producing signal while the sequencer transport is stopped.
    assert.equal(await page.locator('[data-id="tone"] [data-active="true"]').count(), 1);
    await selectWire(page, 'tone');
    await panel.getByText(/≈ 4[34]\d/).waitFor();
    if (native) {
      const peer = await browser.newPage({ viewport: { width: 1600, height: 1000 } });
      await peer.goto(url);
      await require('./activate-audio.cjs')(peer);
      await peer.waitForSelector('[data-id="control"]');
      await peer.getByRole('button', { name: /fit view/i }).click();
      await selectWire(peer, 'control');
      await peer.getByLabel('Connection inspector').getByText('Steady value / DC', { exact: true }).waitFor();
      await panel.getByText(/≈ 4[34]\d/).waitFor();
      await peer.close();
    }
    await panel.getByRole('button', { name: 'Disconnect wire', exact: true }).click();
    await page.waitForFunction(() => !window.__editor.getState().document.connections.some((c) => c.id === 'tone'));
    await page.getByRole('button', { name: /Undo/ }).click();
    await page.locator('[data-id="tone"] [data-active="true"]').waitFor();
    assert.deepEqual(errors, []);
    assert.equal(await page.evaluate(() => window.__editor.getState().lastError), null);
    console.log(`PASS ${native ? 'native WebSocket' : 'WASM'} connection activity, 5/20/50/100 ms windows, vertical wheel zoom and reset, unchanged meters, frequency lock, FFT, freeze, DC clipping, MIDI waterfall, stop, delete/undo${native ? ', and concurrent scopes' : ''}`);
    console.log(`Screenshots: ${artifacts}`);
  } catch (error) {
    console.error(log);
    if (page) { console.error(await page.evaluate(async () => ({ error: window.__editor?.getState().lastError, selected: window.__editor?.getState().selectedConnection, monitor: await window.__editor?.getState().readConnections(['tone'], 'tone').catch((e) => e.message) }))); await page.screenshot({ path: path.join(artifacts, 'failure.png') }); }
    throw error;
  } finally { if (browser) await browser.close(); server.kill(); }
})().catch((error) => { console.error(error); process.exitCode = 1; });
