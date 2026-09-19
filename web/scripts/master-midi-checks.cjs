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
    const access = { inputs: new Map([[input.id, input]]), outputs: new Map([[output.id, output]]), onstatechange: null };
    Object.defineProperty(navigator, 'requestMIDIAccess', { configurable: true, value: async () => access });
    window.__masterMidi = { input, access, received, send(bytes) { input.dispatchEvent(Object.assign(new Event('midimessage'), { data: new Uint8Array(bytes) })); } };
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
  await page.getByRole('button', { name: 'Enable MIDI', exact: true }).click();
  await page.getByRole('combobox', { name: 'Master keyboard', exact: true }).selectOption('master-in');
  await page.evaluate(async () => {
    const s = window.__editor.getState();
    await s.bindMidi('out', s.midiDevices.find(d => d.id === 'master-out'));
  });
  await page.getByRole('button', { name: 'Select lane Bass', exact: true }).click();
  const before = await page.evaluate(() => JSON.stringify(window.__editor.getState().document));
  await page.evaluate(() => window.__masterMidi.send([0x92, 69, 87]));
  await page.waitForFunction(() => window.__masterMidi.received.some(bytes => bytes.join() === '146,69,87'));
  assert.equal((await state()).playing, false);
  await page.getByRole('button', { name: 'Select lane Second', exact: true }).click();
  await page.waitForFunction(() => window.__masterMidi.received.some(bytes => bytes.join() === '178,123,0'));
  assert.equal(await page.evaluate(() => JSON.stringify(window.__editor.getState().document)), before);
  await page.evaluate(() => window.__masterMidi.send([0x82, 69, 0]));

  // The global record button applies a draft before arming, without starting the transport.
  await page.getByRole('button', { name: 'Select Keyboard melody on Bass', exact: true }).dblclick();
  const editor = page.getByRole('region', { name: 'Sequencer editor', exact: true });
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
  await page.evaluate(() => { for (let note = 74; note < 82; note++) window.__masterMidi.send([0x90, note, 104]); });
  await page.waitForTimeout(140);
  await page.evaluate(() => { for (let note = 74; note < 82; note++) window.__masterMidi.send([0x80, note, 0]); });
  await page.waitForFunction(() => window.__masterMidi.received.some(bytes => bytes.join() === '128,81,0'));
  assert.equal(await page.evaluate(() => window.__workletTraffic.plans), capturePlans, 'recorded notes must not install render plans');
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
  await page.waitForFunction(() => !window.__editor.getState().playing && !window.__editor.getState().sequenceBusy);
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
