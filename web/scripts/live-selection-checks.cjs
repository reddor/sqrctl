const assert = require('node:assert/strict');
const path = require('node:path');

module.exports = async (page, artifacts) => {
  await page.setViewportSize({ width: 1280, height: 768 });
  await page.evaluate(async () => {
    const s = window.__editor.getState();
    await s.stop();
    await s.deleteSelection(s.document.nodes.filter(n => n.parent === 'root').map(n => n.id));
    const phrase = (id, name, note) => ({ id, name, length: 4, notes: [{ beat: 0, duration: .5, note, velocity: 90, channel: 0 }] });
    await s.loadDocument(JSON.stringify({ operations: [
      { op: 'node.create', id: 'bass', type: 'sequencer', name: 'Bass', data: {
        patterns: [phrase('a', 'Pulse', 48), phrase('b', 'Hook', 52)], slots: ['a', 'b'], clips: [{ id: 'intro', pattern: 'a', beat: 0, length: 8 }] } },
      { op: 'node.create', id: 'keys', type: 'sequencer', name: 'Keys', data: {
        patterns: [phrase('k', 'Chords', 60)], slots: ['k', null, 'k'], clips: [] } },
      { op: 'node.create', id: 'motion', type: 'automation', name: 'Motion', data: {
        patterns: [{ id: 'cv', name: 'Rise', length: 4, points: [{ beat: 0, values: [0] }, { beat: 4, values: [1] }] }],
        slots: [null, 'cv'], clips: [], idle: [0] } },
    ] }));
    s.setWorkspace('live');
  });
  const button = name => page.getByRole('button', { name, exact: true });
  const selected = page.locator('.clip-name[aria-pressed=true]');
  const bass = button('Select Pulse on Bass'), keys = button('Select Chords on Keys'), motion = button('Select Rise on Motion');
  const bank = id => page.evaluate(id => window.__editor.getState().document.nodes.find(n => n.id === id).data, id);
  const waitForSlot = (id, row, expected) => page.waitForFunction(([id, row, expected]) =>
    window.__editor.getState().document.nodes.find(n => n.id === id).data.slots[row] === expected, [id, row, expected], { timeout: 5000 });
  const ctrl = { modifiers: ['Control'] }, shift = { modifiers: ['Shift'] };
  await page.getByRole('combobox', { name: 'Launch quantization' }).selectOption('0');
  await button('Create pattern in Motion, scene 3').dragTo(bass);
  assert.equal(await selected.count(), 5, 'Dragging from a vacant cell selects the rectangle without creating a pattern');
  await button('Copy slots').click();
  await button('Copy to Bass, scene 3').focus();
  assert.equal(await page.locator('.live-slot.drop-blocked').count(), 5, 'A collision blocks the entire preview');
  await page.keyboard.press('Escape');
  assert.equal(await selected.count(), 5, 'Cancelling a transfer keeps the selection');
  assert.ok(await bass.evaluate(el => document.activeElement === el));
  await bass.click();
  await motion.click(shift);
  assert.equal(await selected.count(), 4, 'Shift range skips empty slots');
  assert.ok(await button('Launch selected').isDisabled());
  await page.getByText('Choose one pattern per channel to launch.').waitFor();
  await page.keyboard.press('Control+a');
  assert.equal(await selected.count(), 5);
  await page.keyboard.press('Escape');
  assert.equal(await selected.count(), 0);
  await bass.click();
  await page.keyboard.press('Shift+ArrowRight');
  assert.equal(await selected.count(), 2);
  await page.keyboard.press('Shift+ArrowDown');
  assert.equal(await selected.count(), 3);
  await button('Select Hook on Bass').click(ctrl);
  await keys.last().click(ctrl);
  assert.equal(await selected.count(), 3);
  assert.ok(await button('Launch selected').isEnabled(), 'Linked repeats share one launch');
  await button('Launch selected').click();
  await page.waitForFunction(() => {
    const lanes = window.__editor.getState().engineStatus.sequencing.lanes;
    return lanes.bass?.mode === 1 && lanes.keys?.mode === 1;
  });
  const lanes = await page.evaluate(() => window.__editor.getState().engineStatus.sequencing.lanes);
  assert.equal(lanes.bass.start, lanes.keys.start);
  assert.ok(!lanes.motion?.mode, 'Unselected channels are untouched');
  await page.screenshot({ path: path.join(artifacts, 'live-selection.png') });
  await button('Stop selected').click();
  await page.waitForFunction(() => ['bass', 'keys'].every(id => window.__editor.getState().engineStatus.sequencing.lanes[id]?.mode === 2));
  await button('Return selected').click();
  await page.waitForFunction(() => Object.values(window.__editor.getState().engineStatus.sequencing.lanes).every(l => !l.mode));
  await page.evaluate(() => window.__editor.getState().stop());

  // Grab the last cell, two rows down and a channel across from the first.
  await page.locator('.live-slot-line').filter({ has: keys }).last().dragTo(button('Create pattern in Keys, scene 6'));
  await waitForSlot('keys', 5, 'k');
  await waitForSlot('bass', 3, 'a');
  assert.equal((await bank('keys')).slots[3], 'k');
  assert.equal(await selected.count(), 3);
  await button('Copy slots').click();
  await button('Copy to Bass, scene 1').hover();
  assert.equal(await page.locator('.live-slot.drop-target').count(), 3);
  await button('Copy to Bass, scene 1').click();
  await button('Select Pulse copy on Bass').waitFor();
  const copied = (await bank('keys')).slots;
  assert.equal(copied[0], copied[2]);
  assert.ok(copied[0] && copied[0] !== 'k');
  assert.equal(await selected.count(), 3);
  await page.keyboard.press('Delete');
  await waitForSlot('keys', 0, null);
  const cleared = await bank('bass');
  assert.equal(cleared.slots[0], null);
  assert.equal(cleared.clips.length, 1);
  assert.equal(cleared.patterns.length, 3);
  await page.keyboard.press('Control+z');
  await waitForSlot('keys', 0, copied[0]);
  assert.equal((await bank('bass')).slots[0], cleared.patterns[2].id, 'One Undo restores the whole block');

  await page.setViewportSize({ width: 390, height: 844 });
  await button('Multi-select').tap();
  await button('Select Pulse copy on Bass').tap();
  await button('Select Chords copy on Keys').first().tap();
  assert.equal(await selected.count(), 2);
  assert.ok(await page.locator('.sequence-selection').evaluate(el => el.scrollWidth <= el.clientWidth && el.scrollHeight <= el.clientHeight));
  await page.screenshot({ path: path.join(artifacts, 'live-selection-mobile.png') });
  await button('Move slots').tap();
  await button('Move to Bass, scene 5').tap();
  await waitForSlot('keys', 4, copied[0]);
  assert.equal((await bank('bass')).slots[4], cleared.patterns[2].id);
  await button('Clear slots').tap();
  await waitForSlot('keys', 4, null);
  await motion.tap();
  await button('Move slots').tap();
  await button('Move to Motion, scene 3').tap();
  await waitForSlot('motion', 2, 'cv');
  assert.equal(await button('Multi-select').getAttribute('aria-pressed'), 'true');
  await button('Deselect').tap();
  assert.equal(await selected.count(), 0);
  assert.equal(await button('Multi-select').getAttribute('aria-pressed'), 'false');
  assert.equal(await page.evaluate(() => window.__editor.getState().lastError), null);
};
