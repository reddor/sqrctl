const assert = require('node:assert/strict');

async function install(page) {
  await page.addInitScript(() => {
    const WorkletNode = window.AudioWorkletNode;
    window.__workletTraffic = { plans: 0, performance: 0, midi: 0, performanceBytes: 0, midiBytes: 0 };
    window.AudioWorkletNode = class extends WorkletNode {
      constructor(...args) {
        super(...args);
        if (args[1] !== 'sqrctl') return;
        const send = this.port.postMessage.bind(this.port);
        this.port.postMessage = (...message) => {
          if (message[0].type === 'plan') window.__workletTraffic.plans++;
          return send(...message);
        };
        this.port.addEventListener('message', ({ data }) => {
          const traffic = window.__workletTraffic;
          if (data.type === 'performance') { traffic.performance++; traffic.performanceBytes = Math.max(traffic.performanceBytes, data.records.buffer.byteLength); }
          if (data.type === 'midi-output') { traffic.midi++; traffic.midiBytes = Math.max(traffic.midiBytes, data.records.buffer.byteLength); }
        });
      }
    };
    const received = [];
    const port = (id, type, name) => Object.assign(new EventTarget(), {
      id, type, name, state: 'connected',
      async open() { return this; }, async close() { return this; },
      send(bytes) { received.push([...bytes]); }, clear() {},
    });
    const input = port('master-in', 'input', 'Studio keyboard'), output = port('master-out', 'output', 'External synth');
    const secondInput = port('second-in', 'input', 'Pad controller'); secondInput.state = 'disconnected';
    const access = { inputs: new Map([[input.id, input], [secondInput.id, secondInput]]), outputs: new Map([[output.id, output]]), onstatechange: null };
    Object.defineProperty(navigator, 'requestMIDIAccess', { configurable: true, value: async () => {
      if (window.__masterMidi.denied) throw new Error('MIDI permission denied');
      return access;
    } });
    window.__masterMidi = { input, secondInput, access, received, denied: false, send(bytes) { input.dispatchEvent(Object.assign(new Event('midimessage'), { data: new Uint8Array(bytes) })); } };
  });
}

module.exports = async function check(page) {
  const state = () => page.evaluate(() => ({ playing: window.__editor.getState().playing, armed: window.__editor.getState().recordArmed, error: window.__editor.getState().lastError }));
  const bank = () => page.evaluate(() => window.__editor.getState().document.nodes.find(n => n.id === 'seq').data);
  await page.evaluate(async () => {
    const s = window.__editor.getState(); await s.stop();
    await s.sequenceEdit([
      { op: 'node.data', id: 'seq', data: { patterns: [{ id: 'master-pattern', name: 'Keyboard melody', length: 4, loop: true, notes: [] }], slots: ['master-pattern', null, null, null], clips: [] } },
      { op: 'node.data', id: 'second', data: { patterns: [{ id: 'other', name: 'Other', length: 4, loop: true, notes: [] }], slots: ['other'], clips: [] } },
    ], 'Keyboard fixture');
    s.setWorkspace('live');
  });
  const keyboard = page.getByRole('button', { name: 'MIDI keyboard', exact: true });
  const chooser = page.getByRole('dialog', { name: 'MIDI keyboard', exact: true });
  assert.equal(await page.getByRole('group', { name: 'Master MIDI controls' }).count(), 0);
  assert.equal(await page.locator('header').getByRole('button', { name: 'MIDI keyboard', exact: true }).count(), 1);
  await page.evaluate(() => { window.__masterMidi.denied = true; });
  await keyboard.click();
  await page.waitForFunction(() => window.__editor.getState().lastError === 'MIDI permission denied');
  assert.equal(await keyboard.getAttribute('aria-pressed'), 'false');
  assert.equal(await chooser.count(), 0);
  await page.evaluate(() => { window.__masterMidi.denied = false; window.__masterMidi.input.state = 'disconnected'; });
  await keyboard.click();
  await chooser.getByText('No MIDI inputs found. Connect a keyboard, then refresh.').waitFor();
  await page.evaluate(() => { window.__masterMidi.input.state = 'connected'; window.__masterMidi.access.onstatechange(); });
  await chooser.getByRole('button', { name: 'Studio keyboard', exact: true }).waitFor();
  await chooser.getByRole('button', { name: 'Close', exact: true }).click();
  await keyboard.click();
  await page.waitForFunction(() => window.__editor.getState().masterMidiId === 'master-in');
  assert.equal(await chooser.count(), 0);
  assert.equal(await keyboard.getAttribute('aria-pressed'), 'true');
  await keyboard.click();
  await page.waitForFunction(() => window.__editor.getState().masterMidiId === null);
  await page.evaluate(() => { window.__masterMidi.secondInput.state = 'connected'; window.__masterMidi.access.onstatechange(); });
  await keyboard.click();
  await chooser.getByRole('button', { name: 'Pad controller', exact: true }).waitFor();
  assert.equal(await chooser.getByRole('button', { name: 'External synth', exact: true }).count(), 0);
  if (process.env.SQRCTL_TEST_ARTIFACTS) await page.screenshot({ path: require('node:path').resolve(__dirname, '..', process.env.SQRCTL_TEST_ARTIFACTS, 'midi-input-dialog.png') });
  const viewport = page.viewportSize();
  await page.setViewportSize({ width: 375, height: 667 });
  const bounds = await chooser.boundingBox();
  assert.ok(bounds.x >= 0 && bounds.x + bounds.width <= 375);
  if (process.env.SQRCTL_TEST_ARTIFACTS) await page.screenshot({ path: require('node:path').resolve(__dirname, '..', process.env.SQRCTL_TEST_ARTIFACTS, 'midi-input-dialog-small.png') });
  await page.setViewportSize(viewport);
  await page.keyboard.press('Escape');
  assert.equal(await chooser.count(), 0);
  assert.equal(await keyboard.evaluate(button => button === document.activeElement), true);
  await keyboard.click();
  await chooser.getByRole('button', { name: 'Pad controller', exact: true }).click();
  await page.waitForFunction(() => window.__editor.getState().masterMidiId === 'second-in');
  assert.equal(await chooser.count(), 0);
  await keyboard.click();
  await chooser.getByRole('button', { name: 'Disconnect keyboard', exact: true }).click();
  await page.waitForFunction(() => window.__editor.getState().masterMidiId === null);
  await keyboard.click();
  await chooser.getByRole('button', { name: 'Studio keyboard', exact: true }).click();
  await page.waitForFunction(() => window.__editor.getState().masterMidiId === 'master-in');
  await page.evaluate(async () => {
    const s = window.__editor.getState();
    await s.bindMidi('out', s.midiDevices.find(d => d.id === 'master-out'));
    await s.sequenceEdit([
      { op: 'node.create', id: 'focus-keys', type: 'midi.input', name: 'Focus keyboard' },
      { op: 'node.create', id: 'input-transpose', type: 'midi.transpose', data: { semitones: 12 } },
      { op: 'node.create', id: 'edit-group', type: 'group', name: 'Edit while playing' },
      { op: 'node.create', id: 'edit-gain', type: 'gain', parent: 'edit-group' },
      { op: 'connect', from: 'focus-keys', output: 'out', to: 'input-transpose', input: 'in' },
      { op: 'connect', from: 'input-transpose', output: 'out', to: 'out', input: 'in' },
    ], 'Input routing fixture');
    s.setWorkspace('patch'); s.select('focus-keys');
  });
  await page.evaluate(() => window.__masterMidi.send([0x93, 61, 85]));
  await page.waitForFunction(() => window.__masterMidi.received.some(bytes => bytes.join() === '147,73,85'));
  const heldStart = await page.evaluate(() => window.__masterMidi.received.length);
  // Selection, empty canvas, group navigation and parameter edits keep held notes
  // and controllers routed through the original input, across every workspace.
  await page.evaluate(async () => {
    const s = window.__editor.getState();
    s.select('input-transpose'); s.select(null);
    s.selectMany(['focus-keys', 'input-transpose']);
    s.navigateToGroup('edit-group'); s.select('edit-gain');
    await s.setParameter('edit-gain', 'gain', [.75]);
    s.navigateToGroup('root'); s.openPattern('motion'); s.closePattern();
    s.setWorkspace('arrange'); s.setWorkspace('live');
  });
  await page.getByRole('button', { name: 'Select lane Filter', exact: true }).click();
  await page.getByRole('button', { name: 'Select Rise on Filter', exact: true }).click();
  await page.getByRole('button', { name: 'Create pattern in Filter, scene 4', exact: true }).click();
  assert.equal(await page.evaluate(() => window.__editor.getState().midiTarget), 'focus-keys');
  assert.equal(await page.getByLabel('Master MIDI destination', { exact: true }).textContent(), '→ Focus keyboard');
  if (process.env.SQRCTL_TEST_ARTIFACTS) await page.screenshot({ path: require('node:path').resolve(__dirname, '..', process.env.SQRCTL_TEST_ARTIFACTS, 'midi-sticky-destination.png') });
  await page.evaluate(() => {
    window.__masterMidi.send([0xb3, 64, 127]);
    window.__masterMidi.send([0xe3, 0, 80]);
    window.__masterMidi.send([0x83, 61, 0]);
    window.__masterMidi.send([0xb3, 64, 0]);
  });
  await page.waitForFunction(() => window.__masterMidi.received.some(bytes => bytes.join() === '179,64,0'));
  const heldMessages = await page.evaluate(start => window.__masterMidi.received.slice(start).map(bytes => bytes.join()), heldStart);
  for (const message of ['179,64,127', '227,0,80', '131,73,0', '179,64,0']) assert.ok(heldMessages.includes(message), message);
  assert.ok(!heldMessages.includes('179,123,0'), 'ordinary editing must not release held MIDI notes');
  await page.evaluate(() => { window.__editor.getState().setWorkspace('patch'); window.__masterMidi.send([0x93, 61, 85]); });
  await page.waitForFunction(() => window.__masterMidi.received.filter(bytes => bytes.join() === '147,73,85').length === 2);
  const inputBefore = await page.evaluate(() => JSON.stringify(window.__editor.getState().document));
  await page.evaluate(() => window.__editor.getState().select('second'));
  await page.waitForFunction(() => window.__masterMidi.received.some(bytes => bytes.join() === '179,123,0'));
  await page.locator('[data-id="focus-keys"] .piano').focus();
  assert.equal(await page.evaluate(() => window.__editor.getState().selected), 'second');
  assert.equal(await page.evaluate(() => window.__editor.getState().midiTarget), 'focus-keys');
  await page.evaluate(() => window.__editor.getState().selectMany(['second']));
  assert.equal(await page.evaluate(() => window.__editor.getState().midiTarget), 'focus-keys');
  await page.evaluate(() => {
    window.__masterMidi.send([0x93, 62, 86]);
    window.__masterMidi.send([0xb3, 1, 91]);
    window.__masterMidi.send([0xe3, 0, 80]);
    window.__masterMidi.send([0x83, 62, 0]);
  });
  await page.waitForFunction(() => ['147,74,86', '179,1,91', '227,0,80', '131,74,0'].every(message => window.__masterMidi.received.some(bytes => bytes.join() === message)));
  assert.equal(await page.evaluate(() => JSON.stringify(window.__editor.getState().document)), inputBefore);
  await page.evaluate(() => window.__editor.getState().setWorkspace('live'));
  await page.getByRole('button', { name: 'Select lane Bass', exact: true }).click();
  const before = await page.evaluate(() => JSON.stringify(window.__editor.getState().document));
  await page.evaluate(() => window.__masterMidi.send([0x92, 69, 87]));
  await page.waitForFunction(() => window.__masterMidi.received.some(bytes => bytes.join() === '146,69,87'));
  assert.equal((await state()).playing, false);
  await page.getByRole('button', { name: 'Select lane Second', exact: true }).click();
  await page.waitForFunction(() => window.__masterMidi.received.some(bytes => bytes.join() === '178,123,0'));
  assert.equal(await page.evaluate(() => JSON.stringify(window.__editor.getState().document)), before);
  await page.evaluate(() => window.__masterMidi.send([0x82, 69, 0]));

  // Switch destinations in place, keeping Patch selection until an explicit reveal.
  await page.getByRole('button', { name: 'Arrange', exact: true }).click();
  const timeline = page.getByLabel('Arrangement timeline', { exact: true });
  const bass = timeline.getByRole('button', { name: 'Select lane Bass', exact: true });
  const second = timeline.getByRole('button', { name: 'Select lane Second', exact: true });
  assert.equal(await second.getAttribute('aria-pressed'), 'true');
  await bass.click();
  assert.equal(await bass.getAttribute('aria-pressed'), 'true');
  assert.equal(await page.evaluate(() => window.__editor.getState().selected), 'second');
  await page.evaluate(() => window.__masterMidi.send([0x94, 67, 83]));
  await page.waitForFunction(() => window.__masterMidi.received.some(bytes => bytes.join() === '148,67,83'));
  await second.click();
  await page.waitForFunction(() => window.__masterMidi.received.some(bytes => bytes.join() === '180,123,0'));
  await page.evaluate(() => window.__masterMidi.send([0x84, 67, 0]));
  assert.equal(await bass.getAttribute('aria-pressed'), 'false');
  assert.equal(await second.getAttribute('aria-pressed'), 'true');
  assert.equal(await page.getByLabel('Master MIDI destination', { exact: true }).textContent(), '→ Second');
  assert.equal(await page.evaluate(() => JSON.stringify(window.__editor.getState().document)), before);
  await bass.dblclick();
  assert.equal(await page.evaluate(() => window.__editor.getState().workspace), 'patch');
  assert.equal(await page.evaluate(() => window.__editor.getState().selected), 'seq');
  await page.getByRole('button', { name: 'Live', exact: true }).click();

  // The global record button applies a draft before arming, without starting the transport.
  await page.getByRole('button', { name: 'Select Keyboard melody on Bass', exact: true }).dblclick();
  const editor = page.getByRole('region', { name: 'Sequencer editor', exact: true });
  await editor.getByLabel('Pattern settings', { exact: true }).click();
  await editor.getByRole('textbox', { name: 'Pattern name' }).fill('Played melody');
  await page.getByRole('button', { name: 'Record pattern', exact: true }).click();
  await page.waitForFunction(() => window.__editor.getState().recordArmed);
  assert.deepEqual(await state(), { playing: false, armed: true, error: null });
  assert.equal((await bank()).patterns[0].name, 'Played melody');
  await page.getByRole('button', { name: 'Play', exact: true }).click();
  await page.waitForFunction(() => window.__editor.getState().engineStatus?.sequencing?.take?.state === 'recording');
  await page.evaluate(() => window.__masterMidi.send([0x93, 72, 91]));
  await page.waitForTimeout(100);
  await page.evaluate(() => { window.__masterMidi.send([0xb3, 64, 127]); window.__masterMidi.send([0x83, 72, 0]); });
  await page.waitForTimeout(100);
  await page.evaluate(() => window.__masterMidi.send([0xb3, 64, 0]));
  await page.getByRole('button', { name: 'Finish recording', exact: true }).click();
  await page.waitForFunction(() => !window.__editor.getState().sequenceBusy && window.__editor.getState().document.nodes.find(n => n.id === 'seq').data.patterns[0].notes.length === 1);
  const overdub = await bank();
  assert.equal(overdub.patterns.length, 1); assert.deepEqual(overdub.slots, ['master-pattern', null, null, null]);
  assert.equal(overdub.patterns[0].notes[0].velocity, 91); assert.equal(overdub.patterns[0].notes[0].channel, 3);
  assert.ok(overdub.patterns[0].notes[0].duration > .25);
  await page.waitForFunction(() => document.querySelectorAll('.piano-note').length === 1);
  await editor.getByRole('button', { name: 'Close editor', exact: true }).click();
  await page.getByRole('button', { name: 'Stop', exact: true }).click();
  await page.waitForFunction(() => !window.__editor.getState().playing && !window.__editor.getState().sequenceBusy);
  await page.getByRole('button', { name: 'Undo', exact: true }).click();
  await page.waitForFunction(() => window.__editor.getState().document.nodes.find(n => n.id === 'seq').data.patterns[0].notes.length === 0);
  assert.equal((await bank()).patterns[0].notes.length, 0);
  await page.getByRole('button', { name: 'Redo', exact: true }).click();
  await page.waitForFunction(() => window.__editor.getState().document.nodes.find(n => n.id === 'seq').data.patterns[0].notes.length === 1);
  assert.equal((await bank()).patterns[0].notes.length, 1);

  // Empty-slot recording pins the lane, creates exactly one pattern, then launches it.
  await page.getByRole('button', { name: 'Record MIDI in Bass, scene 4', exact: true }).click();
  await page.waitForFunction(() => window.__editor.getState().engineStatus?.sequencing?.take?.state === 'recording');
  const capturePlans = await page.evaluate(() => window.__workletTraffic.plans);
  await page.getByRole('button', { name: 'Select lane Second', exact: true }).click();
  assert.equal(await page.getByLabel('Master MIDI destination', { exact: true }).textContent(), '→ Bass', 'show the actual pinned recording destination');
  assert.equal(await page.getByRole('button', { name: 'Select lane Bass', exact: true }).getAttribute('aria-pressed'), 'true');
  // An explicit input overrides the pinned sequencer and uses its own wires.
  await page.evaluate(() => { const s = window.__editor.getState(); s.setWorkspace('patch'); s.select('focus-keys'); window.__masterMidi.send([0x95, 60, 88]); window.__masterMidi.send([0x85, 60, 0]); });
  await page.waitForFunction(() => window.__masterMidi.received.some(bytes => bytes.join() === '149,72,88') && window.__masterMidi.received.some(bytes => bytes.join() === '133,72,0'));
  // This input is wired to Bass, so its notes are captured by the existing take.
  await page.evaluate(() => window.__editor.getState().select('keys'));
  await page.evaluate(() => { for (let note = 74; note < 82; note++) window.__masterMidi.send([0x90, note, 104]); });
  await page.waitForTimeout(140);
  await page.evaluate(() => { for (let note = 74; note < 82; note++) window.__masterMidi.send([0x80, note, 0]); });
  await page.waitForFunction(() => window.__masterMidi.received.some(bytes => bytes.join() === '128,81,0'));
  assert.equal(await page.evaluate(() => window.__workletTraffic.plans), capturePlans, 'recorded notes must not install render plans');
  await page.evaluate(() => window.__editor.getState().setWorkspace('live'));
  await page.getByRole('button', { name: 'Finish recording in Bass, scene 4', exact: true }).click();
  await page.waitForFunction(() => !window.__editor.getState().sequenceBusy && !!window.__editor.getState().document.nodes.find(n => n.id === 'seq').data.slots[3]);
  const captured = await bank(), id = captured.slots[3];
  assert.equal(captured.patterns.length, 2); assert.equal(captured.slots[1], null); assert.equal(captured.slots[2], null);
  assert.equal(captured.patterns[1].notes[0].note, 74); assert.equal(captured.patterns[1].length % 4, 0);
  assert.equal(captured.patterns[1].notes.length, 8);
  await page.waitForFunction(id => window.__editor.getState().engineStatus?.sequencing?.lanes?.seq?.patternId === id, id);
  const launchPlans = await page.evaluate(() => window.__workletTraffic.plans);
  await page.evaluate(id => window.__editor.getState().launchPatterns([{ nodeId: 'seq', patternId: id }], 0), id);
  await page.waitForTimeout(100);
  assert.equal(await page.evaluate(() => window.__workletTraffic.plans), launchPlans, 'Live launches must not install render plans');

  await page.getByRole('button', { name: 'Stop', exact: true }).click();
  await page.waitForFunction(() => !window.__editor.getState().playing && window.__editor.getState().engineStatus?.playing === false && !window.__editor.getState().sequenceBusy);
  await page.getByRole('button', { name: 'Record arrangement', exact: true }).click();
  await page.waitForFunction(() => window.__editor.getState().recordArmed);
  assert.deepEqual(await state(), { playing: false, armed: true, error: null });
  await page.getByRole('button', { name: 'Disarm recording', exact: true }).click();
  assert.equal((await state()).playing, false);

  const count = (await bank()).patterns.length;
  await page.getByRole('button', { name: 'Record MIDI in Bass, scene 2', exact: true }).click();
  await page.waitForFunction(() => window.__editor.getState().engineStatus?.sequencing?.take?.state === 'recording');
  await page.getByRole('button', { name: 'Stop', exact: true }).click();
  await page.waitForFunction(() => !window.__editor.getState().sequenceBusy && !window.__editor.getState().playing);
  assert.equal((await bank()).patterns.length, count);
  await page.getByRole('button', { name: 'Record MIDI in Bass, scene 3', exact: true }).click();
  await page.waitForFunction(() => window.__editor.getState().engineStatus?.sequencing?.take?.state === 'recording');
  await page.evaluate(() => window.__masterMidi.send([0x90, 77, 99]));
  await page.waitForTimeout(100);
  await page.getByRole('button', { name: 'Stop', exact: true }).click();
  await page.waitForFunction(count => !window.__editor.getState().sequenceBusy && window.__editor.getState().document.nodes.find(n => n.id === 'seq').data.patterns.length === count + 1, count);
  assert.equal((await state()).playing, false);
  assert.equal((await bank()).patterns.at(-1).notes[0].note, 77);
  assert.ok((await bank()).patterns.at(-1).notes[0].duration > 0);

  // Deletion clears a sticky destination; undo must not silently attach the
  // keyboard to the replacement node, even though its ID is the same.
  await page.evaluate(async () => {
    const s = window.__editor.getState();
    s.selectMidiTarget('focus-keys');
    await s.deleteNode('focus-keys');
  });
  assert.equal(await page.evaluate(() => window.__editor.getState().midiTarget), null);
  await page.evaluate(() => window.__editor.getState().undo());
  assert.equal(await page.evaluate(() => window.__editor.getState().midiTarget), null);
  assert.equal(await page.getByLabel('Master MIDI destination', { exact: true }).textContent(), 'Select a MIDI node');

  // Hot unplug relinquishes the master and sends the release to its last destination.
  await page.getByRole('button', { name: 'Select lane Bass', exact: true }).click();
  await page.evaluate(() => { window.__masterMidi.received.length = 0; window.__masterMidi.send([0x90, 76, 100]); });
  await page.waitForFunction(() => window.__masterMidi.received.some(bytes => bytes.join() === '144,76,100'));
  await page.evaluate(() => { window.__masterMidi.input.state = 'disconnected'; window.__masterMidi.access.onstatechange(); });
  await page.waitForFunction(() => window.__editor.getState().masterMidiId === null && window.__masterMidi.received.some(bytes => bytes.join() === '176,123,0'));
  assert.equal((await state()).error, null);
  const traffic = await page.evaluate(() => window.__workletTraffic);
  assert.ok(traffic.performance > 0 && traffic.midi > 0);
  assert.equal(traffic.performanceBytes, 128 * 56, 'recording and launch events must not clone the WASM heap');
  assert.equal(traffic.midiBytes, 128 * 5 * 4, 'MIDI output must not clone the WASM heap');
};
module.exports.install = install;
