// Real WASM/AudioWorklet and editor, with deterministic browser MIDI ports.
const { spawn } = require('node:child_process');
const { once } = require('node:events');
const path = require('node:path');
const assert = require('node:assert/strict');
const { chromium } = require('playwright');
(async () => {
  const root = path.resolve(__dirname, '../..');
  const server = spawn(process.execPath, [path.join(root, 'web/node_modules/vite/bin/vite.js'), '--port', '5210', '--strictPort'], { cwd: path.join(root, 'web'), windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'] });
  let browser, page, log = '';
  server.stderr.on('data', (data) => { log += data; });
  try {
    await new Promise((resolve, reject) => {
      const timer = setTimeout(() => reject(new Error(log || 'Vite startup timeout')), 15000);
      server.stdout.on('data', (data) => { if (String(data).includes('5210')) { clearTimeout(timer); resolve(); } });
      server.on('error', reject);
    });
    browser = await chromium.launch({ headless: true, executablePath: process.env.SQRCTL_BROWSER || undefined, args: ['--autoplay-policy=no-user-gesture-required'] });
    page = await browser.newPage({ viewport: { width: 1600, height: 1000 } });
    const errors = []; page.on('pageerror', (e) => errors.push(e.message));
    await page.addInitScript(() => {
      window.__sliderEvents = [];
      for (const type of ['pointerdown', 'pointermove', 'pointerup', 'keydown', 'keyup', 'input', 'change']) document.addEventListener(type, (e) => {
        if (e.target?.type === 'range' && e.target.getAttribute('aria-label')?.startsWith('gain')) window.__sliderEvents.push({ type, ctrl: e.ctrlKey, alt: e.altKey, value: e.target.value, label: e.target.getAttribute('aria-label') });
      }, true);
      const received = [];
      const port = (id, type, name) => Object.assign(new EventTarget(), { id, type, name, state: 'connected', connection: 'closed', open() { this.connection = 'open'; return Promise.resolve(this); }, close() { this.connection = 'closed'; return Promise.resolve(this); }, send(data) { received.push([...data]); }, clear() {} });
      const input = port('test-input', 'input', 'Test keyboard'), output = port('test-output', 'output', 'Test synth');
      const access = { inputs: new Map([[input.id, input]]), outputs: new Map([[output.id, output]]), onstatechange: null };
      Object.defineProperty(navigator, 'requestMIDIAccess', { value: async () => access, configurable: true });
      window.__midiFixture = { input, output, access, received, send(bytes) { input.dispatchEvent(Object.assign(new Event('midimessage'), { data: new Uint8Array(bytes) })); } };
    });
    await require('./seed-local-patch.cjs')(page);
    await page.goto('http://127.0.0.1:5210');
    await require('./activate-audio.cjs')(page);
    await page.waitForFunction(() => window.__editor?.getState().connected);
    const ids = await page.evaluate(async () => {
      const s = window.__editor.getState(), ids = {};
      await s.deleteSelection(s.document.nodes.filter((n) => n.id !== 'root').map((n) => n.id));
      await s.persistPositions([{ id: 'mixer-sum', position: [1230, 30] }, { id: 'master', position: [1230, 380] }]);
      for (const [key, type, position] of [['input', 'midi.input', [30, 30]], ['transpose', 'midi.transpose', [430, 30]], ['output', 'midi.output', [830, 30]], ['gain', 'gain', [30, 700]]]) {
        await s.createNode(type, position); ids[key] = window.__editor.getState().selected;
      }
      await s.setNodeData(ids.transpose, { semitones: 12 });
      await s.connectPorts(ids.input, 'out', ids.transpose, 'in'); await s.connectPorts(ids.transpose, 'out', ids.output, 'in');
      s.select(ids.input); return ids;
    });
    await page.getByRole('button', { name: 'Enable browser MIDI', exact: true }).click();
    await page.getByLabel('MIDI input device', { exact: true }).selectOption({ label: 'Test keyboard' });
    await page.getByRole('button', { name: 'Connect device', exact: true }).click();
    await page.waitForFunction((id) => window.__editor.getState().midiOwnedNodes.includes(id), ids.input);
    await page.evaluate((id) => window.__editor.getState().select(id), ids.output);
    await page.getByLabel('MIDI output device', { exact: true }).selectOption({ label: 'Test synth' });
    await page.getByRole('button', { name: 'Connect device', exact: true }).click();
    await page.waitForFunction((id) => window.__editor.getState().midiOwnedNodes.includes(id), ids.output);
    await page.evaluate(() => window.__midiFixture.send([0x90, 60, 96]));
    await page.waitForFunction(() => window.__midiFixture.received.some((m) => m.join() === '144,72,96'));
    await page.evaluate(() => window.__midiFixture.send([0x80, 60, 0]));
    await page.waitForFunction(() => window.__midiFixture.received.some((m) => m.join() === '128,72,0'));
    const beforeKeyboard = await page.evaluate(() => window.__editor.getState().document);
    const keyboard = page.locator(`[data-id="${ids.input}"] .node-keyboard`);
    assert.equal(await page.locator('.midi-properties .piano').count(), 0);
    await keyboard.locator('.piano').focus();
    await page.keyboard.down('a');
    await page.waitForFunction(() => window.__midiFixture.received.some((m) => m.join() === '144,72,100'));
    await page.keyboard.up('a');
    await keyboard.getByRole('button', { name: 'Octave up', exact: true }).click();
    await keyboard.locator('.piano').focus();
    await page.keyboard.down('a');
    await page.waitForFunction(() => window.__midiFixture.received.some((m) => m.join() === '144,84,100'));
    // Octave changes release the old pitch, including when its key remains down.
    await keyboard.getByRole('button', { name: 'Octave down', exact: true }).click();
    await page.waitForFunction(() => window.__midiFixture.received.some((m) => m.join() === '128,84,0'));
    await page.keyboard.up('a');
    await page.evaluate(() => window.__midiFixture.send([0x90, 64, 96]));
    await page.waitForFunction(() => window.__midiFixture.received.some((m) => m.join() === '144,76,96'));
    await page.evaluate(() => window.__midiFixture.send([0x80, 64, 0]));
    await page.evaluate(() => { window.__midiFixture.received.length = 0; });
    await keyboard.locator('.piano').focus(); await page.keyboard.down('d');
    await page.waitForFunction(() => window.__midiFixture.received.some((m) => m.join() === '144,76,100'));
    // The editor disables input while resubscribing; cleanup must still send note-offs.
    await page.evaluate(() => window.__editor.setState({ connected: false }));
    await page.waitForFunction(() => window.__midiFixture.received.some((m) => m.join() === '128,76,0'));
    await page.keyboard.up('d');
    await page.evaluate(() => window.__editor.setState({ connected: true }));
    assert.deepEqual(await page.evaluate(() => window.__editor.getState().document), beforeKeyboard);
    await page.screenshot({ path: path.join(root, 'build/midi/inline-keyboard.png') });
    await page.evaluate(() => { const m = window.__midiFixture; m.input.state = 'disconnected'; m.access.onstatechange(); });
    await page.waitForFunction((id) => !window.__editor.getState().document.nodes.find((n) => n.id === id).data.available, ids.input);
    await page.evaluate((id) => window.__editor.getState().select(id), ids.output);
    await page.getByRole('button', { name: 'Release device', exact: true }).click();
    await page.waitForFunction(() => window.__midiFixture.output.connection === 'closed');
    assert.ok(await page.evaluate(() => window.__midiFixture.received.some((m) => m.join() === '191,120,0')));

    await page.evaluate(async (id) => { const s = window.__editor.getState(); s.select(id); await s.setParameter(id, 'gain', [0.5]); }, ids.gain);
    const canvas = page.locator(`[data-id="${ids.gain}"]`);
    const values = () => page.evaluate((id) => window.__editor.getState().document.nodes.find((n) => n.id === id).parameters.gain, ids.gain);
    const clickSlider = async (name, modifiers) => {
      const slider = canvas.getByRole('slider', { name, exact: true });
      const box = await slider.boundingBox();
      await slider.click({ modifiers, position: { x: box.width * .8, y: box.height / 2 } });
    };
    await clickSlider('gain', ['Control']);
    // Stereo creation and the pointer's value edit are separate serialized
    // writes. Await both before using the left value as the next assertion's baseline.
    await page.waitForFunction((id) => { const values = window.__editor.getState().document.nodes.find((n) => n.id === id).parameters.gain; return values.length === 2 && values[0] !== 0.5; }, ids.gain);
    assert.equal((await values())[1], 0.5);
    const leftBefore = (await values())[0];
    await clickSlider('gain channel 2', ['Alt']);
    await page.waitForFunction((id) => window.__editor.getState().document.nodes.find((n) => n.id === id).parameters.gain[1] !== 0.5, ids.gain);
    assert.equal((await values())[0], leftBefore);
    const before = await values();
    const slider = canvas.getByRole('slider', { name: 'gain channel 1', exact: true });
    await slider.press('ArrowLeft');
    await page.waitForFunction(({ id, before }) => window.__editor.getState().document.nodes.find((n) => n.id === id).parameters.gain[0] < before, { id: ids.gain, before: before[0] });
    const linked = await values();
    assert.ok(Math.abs((linked[0] - before[0]) - (linked[1] - before[1])) < 0.00001);
    await slider.click({ modifiers: ['Control', 'Alt'] });
    await page.waitForFunction((id) => window.__editor.getState().document.nodes.find((n) => n.id === id).parameters.gain.length === 1, ids.gain);
    assert.equal((await values())[0], linked[0]);
    assert.deepEqual(await page.evaluate(() => window.__editor.getState().selectedIds), [ids.gain]);
    await page.getByRole('button', { name: 'Mono → Stereo', exact: true }).filter({ hasText: 'Mono' }).last().click();
    await page.getByText('Slider range', { exact: true }).last().click();
    await page.screenshot({ path: path.join(root, 'build/midi/stereo-properties.png') });
    await page.evaluate((id) => window.__editor.getState().select(id), ids.input);
    await page.screenshot({ path: path.join(root, 'build/midi/midi-properties.png') });
    assert.equal(await page.evaluate(() => window.__editor.getState().lastError), null);
    assert.deepEqual(errors, []);
    console.log('Browser MIDI: actual WASM input → transpose → output, unplug/release/panic, Ctrl/Alt stereo gestures, linked offsets and mono passed.');
  } catch (error) {
    if (page) console.error('MIDI/slider state:', await page.evaluate(() => ({ events: window.__sliderEvents, error: window.__editor?.getState().lastError, gain: window.__editor?.getState().document?.nodes.filter((n) => n.type === 'gain').map((n) => n.parameters) })).catch(() => null));
    throw error;
  } finally {
    await browser?.close();
    if (server.exitCode === null) { server.kill(); await once(server, 'exit'); }
  }
})().catch((error) => { console.error(error); process.exitCode = 1; });
