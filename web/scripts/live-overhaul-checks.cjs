const assert = require('node:assert/strict');
const path = require('node:path');

module.exports = async (page, artifacts) => {
  await page.evaluate(async () => {
    const s = window.__editor.getState();
    await s.stop();
    await s.discardRecording();
    await s.deleteSelection(window.__editor.getState().document.nodes.filter(n => n.parent === 'root').map(n => n.id));
    await s.loadDocument(JSON.stringify({ operations: [
      { op: 'node.create', id: 'seq', type: 'sequencer', name: 'Bass', data: { patterns: [{ id: 'p', name: 'Pulse', length: 4, notes: [{ beat: 0, duration: .5, note: 48, velocity: 90, channel: 0 }] }], slots: ['p', 'p'], clips: [{ id: 'clip', pattern: 'p', beat: 0, length: 128 }] } },
      { op: 'node.create', id: 'motion', type: 'automation', name: 'Motion', data: { patterns: [{ id: 'cv', name: 'Rise', length: 4, points: [{ beat: 0, values: [.2, .7] }, { beat: 4, values: [.7, .2] }] }], slots: ['cv'], clips: [], idle: [.2, .7] } },
    ] }));
    s.setWorkspace('live');
  });
  const bank = id => page.evaluate(id => window.__editor.getState().document.nodes.find(n => n.id === id).data, id);
  const healthy = async () => assert.equal(await page.evaluate(() => window.__editor.getState().lastError), null);
  const undo = async () => { await page.evaluate(() => window.__editor.getState().undo()); await healthy(); };
  const button = name => page.getByRole('button', { name, exact: true });
  const confirmDelete = async (name, impact) => {
    await button(name).first().click();
    await button('Delete pattern…').click();
    assert.match(await page.getByRole('dialog').innerText(), impact);
    await button('Delete everywhere').click();
  };
  await healthy();
  await page.getByRole('combobox', { name: 'Launch quantization' }).selectOption('0');
  const bounds = await page.getByRole('table', { name: 'Pattern launcher' }).boundingBox();
  const area = await page.locator('.sequence-stage').boundingBox();
  assert.ok(bounds.width > area.width - 30, 'Live fills the available width');
  assert.equal(Math.round((await page.locator('.live-grid thead th').nth(1).boundingBox()).width), 120, 'Channels stay at a fixed width');
  assert.ok(await page.locator('.live-spare-slot').count() > 0, 'Grid continues into space for additional channels');
  assert.ok(bounds.height >= area.height - 2, 'Live fills the available height');
  const rows = await page.locator('.live-grid tbody tr').count();
  assert.ok(rows >= 8);
  const source = page.locator('.live-slot-line').filter({ has: page.getByRole('button', { name: 'Select Pulse on Bass', exact: true }) }).first();
  await source.dragTo(page.getByRole('button', { name: `Create pattern in Bass, scene ${rows}`, exact: true }));
  await page.waitForFunction(row => window.__editor.getState().document.nodes.find(n => n.id === 'seq').data.slots[row] === 'p', rows - 1);
  assert.ok(await page.locator('.live-grid tbody tr').count() >= rows + 2, 'Dropping creates fresh trailing scenes');
  await undo();
  await page.keyboard.down('Control');
  try { await source.dragTo(page.getByRole('button', { name: 'Create pattern in Bass, scene 3', exact: true })); }
  finally { await page.keyboard.up('Control'); }
  await page.waitForFunction(() => window.__editor.getState().document.nodes.find(n => n.id === 'seq').data.patterns.length === 2);
  const duplicate = (await bank('seq')).slots[2];
  assert.notEqual(duplicate, 'p', 'Ctrl-drag creates an independent pattern');
  await confirmDelete('Select Pulse copy on Bass', /1 Live slot and removes 0 arrangement clips/);
  await page.waitForFunction(() => window.__editor.getState().document.nodes.find(n => n.id === 'seq').data.slots[2] === null);
  assert.deepEqual((await bank('seq')).slots.slice(0, 2), ['p', 'p']);
  assert.equal((await bank('seq')).clips.length, 1, 'Deleting a duplicate preserves the original arrangement');
  await undo();
  assert.equal((await bank('seq')).slots[2], duplicate);
  await undo();
  await button('Select Pulse on Bass').first().click();
  await page.keyboard.press('Delete');
  await page.getByRole('dialog').waitFor();
  await page.keyboard.press('Escape');
  assert.equal((await bank('seq')).patterns.length, 1, 'Cancelling deletion preserves all uses');
  await button('Clear slot').click();
  await page.getByLabel('Assign existing pattern').waitFor();
  assert.deepEqual((await bank('seq')).slots.slice(0, 2), [null, 'p']);
  assert.equal((await bank('seq')).clips.length, 1);
  await page.getByLabel('Assign existing pattern').selectOption('p');
  await button('Copy slot').click();
  await page.keyboard.press('Escape');
  assert.equal(await button('Copy to Bass, scene 3').count(), 0, 'Escape cancels slot placement');
  await button('Move slot').click();
  assert.ok(await button('Move to Motion, scene 3').isDisabled());
  await page.keyboard.press('ArrowDown');
  await page.keyboard.press('ArrowDown');
  assert.equal(await button('Move to Bass, scene 3').evaluate(el => el === document.activeElement), true);
  await page.keyboard.press('Enter');
  await page.waitForFunction(() => window.__editor.getState().document.nodes.find(n => n.id === 'seq').data.slots[2] === 'p');
  assert.deepEqual((await bank('seq')).slots.slice(0, 3), [null, 'p', 'p']);
  await undo();
  await button('Select Pulse on Bass').first().click();
  await button('Copy slot').click();
  await button('Copy to Bass, scene 3').click();
  await page.waitForFunction(() => window.__editor.getState().document.nodes.find(n => n.id === 'seq').data.patterns.length === 2);
  assert.notEqual((await bank('seq')).slots[2], 'p');
  await undo();
  await confirmDelete('Select Pulse on Bass', /2 Live slots and removes 1 arrangement clip/);
  await page.waitForFunction(() => window.__editor.getState().document.nodes.find(n => n.id === 'seq').data.patterns.length === 0);
  assert.deepEqual((await bank('seq')).slots, [null, null]);
  assert.deepEqual((await bank('seq')).clips, []);
  await undo();
  assert.equal((await bank('seq')).clips.length, 1);
  await confirmDelete('Select Rise on Motion', /1 Live slot and removes 0 arrangement clips/);
  await page.waitForFunction(() => window.__editor.getState().document.nodes.find(n => n.id === 'motion').data.patterns.length === 0);
  assert.deepEqual((await bank('motion')).idle, [.2, .7]);
  await page.getByRole('button', { name: 'Create pattern in Motion, scene 1', exact: true }).dblclick();
  await page.getByRole('button', { name: 'Close editor', exact: true }).click();
  assert.equal((await bank('motion')).patterns[0].points[0].values.length, 2);
  await healthy();
  const waitModes = (seq, motion) => page.waitForFunction(({ seq, motion }) => {
    const lanes = window.__editor.getState().engineStatus.sequencing.lanes;
    return lanes.seq?.mode === seq && lanes.motion?.mode === motion;
  }, { seq, motion });
  await page.getByRole('button', { name: 'Launch scene 1', exact: true }).click();
  await waitModes(1, 1);
  await page.locator('.lane-status[data-state="Playing"]').first().waitFor();
  const playing = await page.evaluate(() => window.__editor.getState().engineStatus.sequencing.lanes);
  await page.evaluate(() => window.__editor.getState().stop());
  await page.waitForFunction(() => !window.__editor.getState().playing);
  await page.locator('.lane-status[data-state="Paused"]').first().waitFor();
  await waitModes(1, 1);
  await page.evaluate(() => window.__editor.getState().play());
  await waitModes(1, 1);
  assert.deepEqual(await page.evaluate(() => window.__editor.getState().engineStatus.sequencing.lanes), playing, 'Resume preserves Live pattern and phase');
  await page.evaluate(() => window.__editor.getState().sequenceEdit([
    { op: 'node.create', id: 'midi-out', type: 'midi.output' },
    { op: 'connect', id: 'seq-out', from: 'seq', output: 'out', to: 'midi-out', input: 'in' },
  ], 'Connect MIDI output'));
  await page.waitForFunction(() => window.__editor.getState().engineStatus.activeRevision === window.__editor.getState().document.revision);
  await waitModes(1, 1);
  assert.deepEqual(await page.evaluate(() => window.__editor.getState().engineStatus.sequencing.lanes), playing, 'Node and routing edits preserve Live playback');
  await undo();
  await waitModes(1, 1);
  await page.getByRole('button', { name: 'Launch scene 2', exact: true }).click();
  assert.match(await button('Launch scene 2').innerText(), /1 play · 1 stop/);
  assert.match(await button('Launch scene 3').innerText(), /Stop all/);
  await waitModes(1, 2);
  await page.getByRole('button', { name: 'Launch scene 3', exact: true }).click();
  await waitModes(2, 2);
  await page.evaluate(() => window.__editor.getState().stop());
  await page.waitForFunction(() => !window.__editor.getState().playing);
  await waitModes(2, 2);
  await page.evaluate(() => window.__editor.getState().play());
  await waitModes(2, 2);
  await page.getByRole('button', { name: 'Launch Pulse on Bass', exact: true }).first().click();
  await page.getByRole('button', { name: 'Stop all channels', exact: true }).click();
  await page.waitForFunction(() => ['seq', 'motion'].every(id => window.__editor.getState().engineStatus.sequencing.lanes[id]?.mode === 2));
  assert.equal(await page.evaluate(() => window.__editor.getState().playing), true);
  await page.getByRole('button', { name: 'Return all to arrangement', exact: true }).click();
  await page.waitForFunction(() => Object.values(window.__editor.getState().engineStatus.sequencing.lanes).every(l => !l.mode));
  await page.screenshot({ path: path.join(artifacts, 'live-overhaul.png') });
  await page.setViewportSize({ width: 900, height: 700 });
  assert.equal(Math.round((await page.locator('.live-grid thead th').nth(1).boundingBox()).width), 120, 'Channel width survives viewport resizing');
  assert.ok(await page.getByRole('button', { name: 'Stop all channels', exact: true }).isVisible());
  assert.ok((await page.locator('.sequence-stage').boundingBox()).height > 300);
  await page.screenshot({ path: path.join(artifacts, 'live-overhaul-small.png') });
  await page.setViewportSize({ width: 1600, height: 1000 });

  // A real engine transaction exercises cascading deletion, wire identities and history.
  await page.evaluate(async () => {
    const s = window.__editor.getState(); await s.stop();
    await s.deleteSelection(window.__editor.getState().document.nodes.filter(n => n.parent === 'root').map(n => n.id));
    await s.loadDocument(JSON.stringify({ operations: [
      { op: 'node.create', id: 'old', type: 'group', name: 'Old effect', metadata: { 'org.example.editor': { position: [350, 100] } } },
      { op: 'node.create', id: 'old-in', type: 'group.input', parent: 'old', data: { port: 'in' } },
      { op: 'node.create', id: 'old-out', type: 'group.output', parent: 'old', data: { port: 'out' } },
      { op: 'node.create', id: 'old-gone', type: 'group.output', parent: 'old', data: { port: 'gone' } },
      { op: 'node.create', id: 'old-change', type: 'group.input', parent: 'old', data: { port: 'level', kind: 'midi' } },
      { op: 'node.create', id: 'source', type: 'gain', metadata: { 'org.example.editor': { position: [0, 100] } } },
      { op: 'node.create', id: 'sink', type: 'gain', metadata: { 'org.example.editor': { position: [700, 100] } } },
      { op: 'node.create', id: 'keys', type: 'midi.input' },
      { op: 'connect', id: 'keep-in', from: 'source', output: 'out', to: 'old', input: 'in' },
      { op: 'connect', id: 'keep-out', from: 'old', output: 'out', to: 'sink', input: 'in' },
      { op: 'connect', id: 'drop-kind', from: 'keys', output: 'out', to: 'old', input: 'level' },
      { op: 'connect', id: 'drop-gone', from: 'old', output: 'gone', to: 'sink', input: 'gain' },
    ] })); s.setWorkspace('patch');
  });
  await healthy();
  const transfer = await page.evaluateHandle(async () => {
    const { gainPreset } = await import('/src/presets/builtins.ts');
    const data = new DataTransfer(); data.setData('application/sqrctl-preset', JSON.stringify(gainPreset)); data.setData('application/sqrctl-preset-group', ''); return data;
  });
  const old = page.locator('.react-flow__node[data-id="old"]');
  await old.dispatchEvent('dragover', { dataTransfer: transfer });
  assert.ok(await old.evaluate(n => n.classList.contains('preset-drop-valid')));
  await old.dispatchEvent('drop', { dataTransfer: transfer });
  await page.waitForFunction(() => {
    const s = window.__editor.getState();
    return !s.document.nodes.some(n => n.id === 'old') && s.document.connections.some(e => e.id === 'keep-in' && e.to === s.selected);
  });
  await healthy();
  const replacement = await page.evaluate(() => window.__editor.getState().selected);
  const after = await page.evaluate(() => window.__editor.getState().document);
  assert.equal(after.connections.filter(e => ['keep-in', 'keep-out'].includes(e.id)).length, 2);
  assert.ok(after.connections.some(e => e.id === 'keep-in' && e.to === replacement));
  assert.ok(after.connections.some(e => e.id === 'keep-out' && e.from === replacement));
  assert.ok(!after.connections.some(e => e.id.startsWith('drop-')));
  assert.ok(!after.nodes.some(n => n.id.startsWith('old-')));
  assert.deepEqual(after.nodes.find(n => n.id === replacement).metadata['org.example.editor'].position, [350, 100]);
  await undo();
  assert.equal(await old.count(), 1);
  assert.equal(await page.evaluate(() => window.__editor.getState().document.connections.filter(e => e.id.startsWith('drop-')).length), 2);
  await page.evaluate(() => window.__editor.getState().redo()); await healthy();
  const instrument = await page.evaluate(async () => {
    const { starterSynthPreset } = await import('/src/presets/builtins.ts');
    const s = window.__editor.getState(); await s.insertPreset(starterSynthPreset, [350, 330], 'root');
    const instrument = window.__editor.getState().selected;
    await s.connectPorts('keys', 'out', instrument, 'midi');
    await s.connectPorts(instrument, 'audio', 'sink', 'in');
    return { id: instrument, title: starterSynthPreset.title };
  });
  await healthy();
  await page.getByRole('button', { name: 'Presets', exact: true }).click();
  await page.getByRole('textbox', { name: 'Search presets' }).fill(instrument.title);
  await page.getByRole('button', { name: instrument.title, exact: true }).dragTo(page.locator(`.react-flow__node[data-id="${instrument.id}"]`));
  const waitForReplacement = id => page.waitForFunction(old => {
    const { document, selected } = window.__editor.getState();
    return !document.nodes.some(n => n.id === old) && document.connections.some(e => e.from === 'keys' && e.to === selected);
  }, id);
  await waitForReplacement(instrument.id);
  await healthy();
  for (const [title, type] of [['Amber suitcase', 'group'], [instrument.title, 'instrument']]) {
    const previous = await page.evaluate(() => window.__editor.getState().selected);
    await page.getByLabel('Search presets').fill(title);
    await button(title).dragTo(page.locator(`.react-flow__node[data-id="${previous}"]`));
    await waitForReplacement(previous);
    const state = await page.evaluate(() => {
      const { document, selected } = window.__editor.getState();
      return { node: document.nodes.find(n => n.id === selected), wires: document.connections.filter(e => e.to === selected || e.from === selected) };
    });
    assert.equal(state.node.type, type);
    assert.equal(state.node.name, title);
    assert(state.wires.some(e => e.from === 'keys' && e.input === 'midi'));
    assert(state.wires.some(e => e.to === 'sink' && e.output === 'audio'));
    await healthy();
  }
  await page.evaluate(async () => {
    const { gainPreset } = await import('/src/presets/builtins.ts');
    const s = window.__editor.getState(), doc = s.document;
    const next = doc.nodes.find(n => n.type === 'instrument');
    if (!next || !doc.connections.some(e => e.from === 'keys' && e.to === next.id && e.input === 'midi') || !doc.connections.some(e => e.from === next.id && e.output === 'audio' && e.to === 'sink')) throw Error('Instrument replacement lost matching wires');
    const before = JSON.stringify(window.__editor.getState().document);
    await s.replacePreset(gainPreset, next.id);
    if (JSON.stringify(window.__editor.getState().document) !== before) throw Error('Mismatched preset mutated the graph');
    if (!window.__editor.getState().lastError?.includes('instrument')) throw Error('Missing mismatch explanation');
    window.__editor.setState({ lastError: null });
  });
  await healthy();
  await page.screenshot({ path: path.join(artifacts, 'preset-replacement.png') });
};
