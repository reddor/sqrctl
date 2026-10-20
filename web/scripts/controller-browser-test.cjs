// Exercise real editor/WASM behavior with MPK mini IV's separate logical ports.
const { spawn } = require('node:child_process');
const { once } = require('node:events');
const path = require('node:path');
const assert = require('node:assert/strict');
const { chromium } = require('playwright');
(async () => {
  const root = path.resolve(__dirname, '../..');
  const server = spawn(process.execPath, [path.join(root, 'web/node_modules/vite/bin/vite.js'), '--port', '5219', '--strictPort'], { cwd: path.join(root, 'web'), stdio: ['ignore', 'pipe', 'pipe'] });
  let log = '', browser, page;
  server.stdout.on('data', data => { log += data; }); server.stderr.on('data', data => { log += data; });
  try {
    await new Promise((resolve, reject) => {
      const timer = setTimeout(() => reject(new Error(log || 'Vite startup timeout')), 15000);
      server.stdout.on('data', data => { if (String(data).includes('5219')) { clearTimeout(timer); resolve(); } });
      server.on('error', reject);
    });
    browser = await chromium.launch({ headless: true, executablePath: process.env.SQRCTL_BROWSER || undefined, args: ['--autoplay-policy=no-user-gesture-required'] });
    page = await browser.newPage({ viewport: { width: 1440, height: 1000 } });
    const errors = []; page.on('pageerror', error => errors.push(error.message));
    await page.addInitScript(() => {
      const received = [];
      const port = (id, name, type = 'input') => Object.assign(new EventTarget(), {
        id, name, type, manufacturer: 'Akai Professional', state: 'connected', connection: 'closed',
        async open() { this.connection = 'open'; return this; }, async close() { this.connection = 'closed'; return this; },
        send(data) { received.push([...data]); }, clear() {},
      });
      const ports = [port('keys', 'MPK mini IV MIDI Port'), port('control', 'MPK mini IV Software Control Port'), port('daw', 'MPK mini IV DAW Port'), port('plugin', 'MPK mini IV Plugin Port'), port('din', 'MPK mini IV DIN Port')];
      const output = port('out', 'Test synth', 'output');
      const access = { inputs: new Map(ports.map(p => [p.id, p])), outputs: new Map([[output.id, output]]), onstatechange: null };
      Object.defineProperty(navigator, 'requestMIDIAccess', { value: async () => access });
      window.__controller = { access, received, send(id, bytes) { access.inputs.get(id).dispatchEvent(Object.assign(new Event('midimessage'), { data: new Uint8Array(bytes) })); } };
    });
    await require('./seed-local-patch.cjs')(page);
    await page.goto('http://127.0.0.1:5219');
    await require('./activate-audio.cjs')(page);
    const ids = await page.evaluate(async () => {
      const s = window.__editor.getState(), ids = {};
      for (const [key, type] of [['keys', 'midi.input'], ['out', 'midi.output'], ['gain', 'gain'], ['other', 'gain']]) {
        await s.createNode(type, [50, 50]); ids[key] = window.__editor.getState().selected;
      }
      await s.connectPorts(ids.keys, 'out', ids.out, 'in');
      await s.enableBrowserMidi();
      await s.bindMidi(ids.out, window.__editor.getState().midiDevices.find(d => d.id === 'out'));
      s.select(ids.keys); return ids;
    });
    // The keyboard shortcut ignores the DAW/Software/Plugin/DIN ports.
    await page.getByRole('button', { name: 'MIDI keyboard', exact: true }).click();
    await page.waitForFunction(() => window.__editor.getState().masterMidiId === 'keys');
    assert.equal(await page.evaluate(() => window.__editor.getState().midiControllerProfile), 'akai-mpk-mini-iv');
    await page.evaluate(() => { for (const bytes of [[0x92, 60, 90], [0xb2, 64, 127], [0xe2, 0, 80], [0x82, 60, 0], [0xb2, 64, 0]]) window.__controller.send('keys', bytes); });
    await page.waitForFunction(() => ['146,60,90', '178,64,127', '226,0,80', '130,60,0', '178,64,0'].every(m => window.__controller.received.some(bytes => bytes.join() === m)));
    await page.evaluate(id => window.__editor.getState().select(id), ids.gain);
    const open = () => page.getByRole('button', { name: 'MIDI controller settings', exact: true }).click();
    const dialog = page.getByRole('dialog', { name: 'MIDI controller settings', exact: true });
    const send = (port, bytes) => page.evaluate(({ port, bytes }) => window.__controller.send(port, bytes), { port, bytes });
    await open();
    await page.getByLabel('MIDI control input', { exact: true }).selectOption('control');
    await page.waitForFunction(() => window.__editor.getState().midiControllerId === 'control');
    await dialog.getByRole('button', { name: 'Learn Play / Stop', exact: true }).click();
    await send('control', [0x90, 76, 127]);
    await page.waitForFunction(() => !window.__editor.getState().midiLearning);
    assert.equal(await page.evaluate(() => window.__editor.getState().playing), false);
    await send('control', [0x80, 76, 64]);
    await send('control', [0x90, 76, 127]);
    await page.waitForFunction(() => { const s = window.__editor.getState(); return s.playing && s.engineStatus?.playing; });
    await send('control', [0x90, 76, 0]);
    assert.equal(await page.evaluate(() => window.__editor.getState().playing), true);
    await send('control', [0x90, 76, 127]);
    await page.waitForFunction(() => !window.__editor.getState().playing);
    await page.evaluate(() => {
      const store = window.__editor, originalStop = store.getState().stop;
      window.__controller.stops = 0;
      store.setState({ stop: async () => { await originalStop(); window.__controller.stops++; } });
      window.__controller.send('control', [0x90, 76, 127]);
      window.__controller.send('control', [0x90, 76, 127]);
    });
    await page.waitForFunction(() => window.__controller.stops === 1);
    assert.equal(await page.evaluate(() => window.__editor.getState().playing), false);
    await dialog.getByRole('button', { name: 'Learn Record', exact: true }).click();
    await send('control', [0xb0, 77, 127]);
    await send('control', [0xb0, 77, 0]);
    await send('control', [0xb0, 77, 127]);
    await page.waitForFunction(() => window.__editor.getState().recordArmed);
    await send('control', [0xb0, 77, 127]);
    await page.waitForFunction(() => !window.__editor.getState().recordArmed);
    await dialog.getByRole('button', { name: 'Learn Knob 1', exact: true }).click();
    await send('keys', [0xb0, 24, 64]);
    await dialog.getByLabel('Knob 1 mode').waitFor();
    await send('keys', [0xb0, 24, 127]);
    await page.waitForFunction(id => window.__editor.getState().document.nodes.find(n => n.id === id).parameters.gain?.[0] === 2, ids.gain);
    await dialog.getByRole('button', { name: 'Learn Undo', exact: true }).click();
    await send('control', [0x90, 73, 127]);
    await send('control', [0x90, 73, 127]);
    await page.waitForFunction(id => (window.__editor.getState().document.nodes.find(n => n.id === id).parameters.gain?.[0] ?? 1) === 1, ids.gain);
    // Relative changes must accumulate even when engine writes are still pending.
    await page.evaluate(async id => { const s = window.__editor.getState(); await s.setSliderRange(id, 'gain', { min: 0, max: 127, step: 1 }); await s.setParameter(id, 'gain', [60]); }, ids.gain);
    await dialog.getByLabel('Knob 1 mode').selectOption('relative-twos-complement');
    await page.evaluate(() => { for (let i = 0; i < 10; i++) window.__controller.send('keys', [0xb0, 24, 1]); });
    await page.waitForFunction(id => window.__editor.getState().document.nodes.find(n => n.id === id).parameters.gain[0] === 70, ids.gain);
    await page.evaluate(async ids => { await window.__editor.getState().connectPorts(ids.other, 'out', ids.gain, 'gain'); }, ids);
    await send('keys', [0xb0, 24, 1]);
    assert.equal(await page.evaluate(id => window.__editor.getState().document.nodes.find(n => n.id === id).parameters.gain[0], ids.gain), 70);
    await page.screenshot({ path: path.join(root, 'build/midi/controller-settings.png') });
    await page.setViewportSize({ width: 375, height: 667 });
    const bounds = await dialog.boundingBox(); assert.ok(bounds.x >= 0 && bounds.x + bounds.width <= 375 && bounds.y >= 0 && bounds.height <= 667);
    assert.equal(await dialog.evaluate(d => d.scrollWidth <= d.clientWidth), true);
    await page.screenshot({ path: path.join(root, 'build/midi/controller-settings-small.png') });
    await page.setViewportSize({ width: 1440, height: 1000 });
    await dialog.getByRole('button', { name: 'Close', exact: true }).click();
    // Mappings survive a reload, but ports are only reopened on user choice.
    await page.reload(); await require('./activate-audio.cjs')(page);
    await open();
    await page.getByLabel('Controller keyboard input').selectOption('keys');
    await page.getByLabel('MIDI control input', { exact: true }).selectOption('control');
    await page.waitForFunction(() => window.__editor.getState().midiControllerBindings.length === 4);
    assert.equal(await dialog.getByLabel('Knob 1 mode').inputValue(), 'relative-twos-complement');
    await dialog.getByRole('button', { name: 'Learn Redo', exact: true }).click();
    await dialog.getByRole('button', { name: 'Close', exact: true }).click();
    assert.equal(await page.evaluate(() => window.__editor.getState().midiLearning), null);
    await page.evaluate(() => { window.__controller.access.inputs.get('keys').state = 'disconnected'; window.__controller.access.onstatechange(); });
    await page.waitForFunction(() => window.__editor.getState().masterMidiId === null && window.__editor.getState().midiControllerId === null);
    await send('control', [0x90, 76, 127]);
    assert.equal(await page.evaluate(() => window.__editor.getState().playing), false);
    assert.deepEqual(errors, []);
    console.log('MIDI controllers: MPK port detection, performance passthrough, learned transport/record/undo, absolute/relative knobs, wired controls, persistence, mobile layout and unplug passed.');
  } catch (error) {
    if (page) console.error('Controller state:', await page.evaluate(() => { const s = window.__editor?.getState(); return s && { error: s.lastError, master: s.masterMidiId, control: s.midiControllerId, learn: s.midiLearning, bindings: s.midiControllerBindings }; }).catch(() => null));
    throw error;
  } finally {
    await browser?.close();
    if (server.exitCode === null) { server.kill(); await once(server, 'exit'); }
  }
})().catch(error => { console.error(error); process.exitCode = 1; });
