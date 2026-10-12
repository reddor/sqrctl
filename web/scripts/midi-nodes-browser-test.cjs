const { spawn } = require('node:child_process');
const path = require('node:path');
const fs = require('node:fs/promises');
const assert = require('node:assert/strict');
const { chromium } = require('playwright');

(async () => {
  const root = path.resolve(__dirname, '../..');
  const server = spawn(process.execPath, [path.join(root, 'web/node_modules/vite/bin/vite.js'), '--port', '5237', '--strictPort'], { cwd: path.join(root, 'web'), windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'] });
  let browser, page, log = '';
  server.stderr.on('data', (data) => { log += data; });
  try {
    await new Promise((resolve, reject) => {
      const timer = setTimeout(() => reject(new Error(log || 'Vite startup timeout')), 15000);
      server.stdout.on('data', (data) => { if (String(data).includes('5237')) { clearTimeout(timer); resolve(); } });
      server.on('error', reject);
    });
    browser = await chromium.launch({ headless: true, executablePath: process.env.SQRCTL_BROWSER || undefined, args: ['--autoplay-policy=no-user-gesture-required'] });
    page = await browser.newPage({ viewport: { width: 1600, height: 1000 } });
    const errors = []; page.on('pageerror', (e) => errors.push(e.message));
    await page.addInitScript(() => {
      const received = [];
      const output = Object.assign(new EventTarget(), { id: 'test-output', type: 'output', name: 'MIDI test output', state: 'connected', connection: 'closed', open() { this.connection = 'open'; return Promise.resolve(this); }, close() { this.connection = 'closed'; return Promise.resolve(this); }, send(data) { received.push([...data]); }, clear() {} });
      Object.defineProperty(navigator, 'requestMIDIAccess', { value: async () => ({ inputs: new Map(), outputs: new Map([[output.id, output]]), onstatechange: null }), configurable: true });
      window.__received = received;
    });
    await require('./seed-local-patch.cjs')(page);
    await page.goto('http://127.0.0.1:5237');
    await require('./activate-audio.cjs')(page);
    await page.waitForFunction(() => window.__editor?.getState().types.has('midi.arpeggiator'));
    const group = await page.evaluate(async () => {
      const s = window.__editor.getState(); await s.createNode('group', [0, 0]);
      return window.__editor.getState().selected;
    });
    await page.getByRole('button', { name: 'Add MIDI input', exact: true }).click();
    await page.waitForFunction(() => window.__editor.getState().document.nodes.some((n) => n.type === 'group.input' && n.data.kind === 'midi'));
    await page.evaluate((id) => window.__editor.getState().select(id), group);
    await page.getByRole('button', { name: 'Add MIDI output', exact: true }).click();
    await page.waitForFunction(() => window.__editor.getState().document.nodes.some((n) => n.type === 'group.output' && n.data.kind === 'midi'));
    await page.evaluate((id) => window.__editor.getState().select(id), group);
    assert.equal(await page.locator(`[data-id="${group}"] .handle.midi`).count(), 2);

    const example = await fs.readFile(path.join(root, 'examples/midi-playground.json'), 'utf8');
    assert(await page.evaluate(async (json) => window.__editor.getState().loadDocument(json), example));
    await page.evaluate(() => window.__editor.getState().select('synth'));
    const bendRange = page.getByLabel('Pitch bend range (± semitones)', { exact: true });
    assert.equal(await bendRange.inputValue(), '2');
    await bendRange.fill('12.5');
    await page.getByRole('button', { name: 'Apply settings', exact: true }).click();
    await page.waitForFunction(() => window.__editor.getState().document.nodes.find((n) => n.id === 'synth').data.pitchBendRange === 12.5);
    await page.evaluate(async () => {
      const s = window.__editor.getState(); await s.enableBrowserMidi();
      const state = window.__editor.getState();
      await state.bindMidi('midi-out', state.midiDevices[0], false); await state.play();
    });
    await page.waitForFunction(() => [60, 64, 67].every((pitch) => window.__received.some((m) => (m[0] & 0xf0) === 0x90 && m[1] === pitch)));
    await page.evaluate(async () => { const s = window.__editor.getState(); await s.stop(); await s.seek(0); s.navigateToGroup('midi-fx'); s.select('chord'); });
    await page.getByLabel('Chord intervals', { exact: true }).fill('0,3,7');
    await page.getByRole('button', { name: 'Apply settings', exact: true }).click();
    await page.waitForFunction(() => window.__editor.getState().document.nodes.find((n) => n.id === 'chord').data.intervals.join() === '0,3,7');
    assert(await page.getByRole('button', { name: 'Apply settings', exact: true }).isDisabled());
    await page.getByRole('button', { name: /fit view/i }).click();
    await page.screenshot({ path: path.join(root, 'build/midi-nodes-browser.png') });
    await page.evaluate(async () => { window.__received.length = 0; await window.__editor.getState().play(); });
    await page.waitForFunction(() => window.__received.some((m) => (m[0] & 0xf0) === 0x90 && m[1] === 63));
    await page.evaluate(async () => { const s = window.__editor.getState(); await s.stop(); await s.seek(4); });
    await page.waitForFunction(async () => {
      const reading = await window.__editor.getState().readConnections(['roots'], '');
      return reading.edges?.[0]?.ready && reading.edges[0].value === 57;
    });
    await page.evaluate(async () => { await window.__editor.getState().seek(2); });
    await page.waitForFunction(async () => {
      const reading = await window.__editor.getState().readConnections(['roots'], '');
      return reading.edges?.[0]?.ready && reading.edges[0].value === 65;
    });
    const saved = await page.evaluate(() => window.__editor.getState().saveDocument());
    assert(await page.evaluate(async (json) => window.__editor.getState().loadDocument(json), saved));
    await page.evaluate(() => { const s = window.__editor.getState(); s.navigateToGroup('root'); s.select('synth'); });
    assert.equal(await bendRange.inputValue(), '12.5');
    assert.equal(await page.evaluate(() => window.__editor.getState().lastError), null);
    assert.deepEqual(errors, []);
    console.log('MIDI group controls, instrument pitch bend range, chord editing, generated arpeggios, save/load and stopped automation passed in browser WASM.');
  } catch (error) {
    if (page) await page.screenshot({ path: path.join(root, 'build/midi-nodes-failure.png') }).catch(() => {});
    throw error;
  } finally { if (browser) await browser.close(); server.kill(); }
})().catch((error) => { console.error(error); process.exitCode = 1; });
