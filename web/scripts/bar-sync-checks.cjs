const assert = require('node:assert/strict');

// Run against the sequencing fixture with the real control worker/AudioWorklet.
module.exports = async function checkBarSync(page) {
  const saved = await page.evaluate(() => window.__editor.getState().saveDocument());
  const lane = () => page.evaluate(() => window.__editor.getState().engineStatus?.sequencing?.lanes.seq);
  const atBar = beat => assert.ok(Math.abs(beat - Math.round(beat / 4) * 4) < .0001, `Expected a bar boundary, got ${beat}`);
  const seekStopped = async beat => {
    const frame = await page.evaluate(async () => { const s = window.__editor.getState(); await s.stop(); return Number(window.__editor.getState().engineStatus.frame); });
    // Stop clears scheduled events. Let the audio callback consume it before
    // submitting the next transport gesture, including with a WS follower.
    await page.waitForFunction(frame => Number(window.__editor.getState().engineStatus.frame) > frame, frame);
    await page.evaluate(beat => window.__editor.getState().seek(beat), beat);
    await page.waitForFunction(beat => Math.abs(window.__editor.getState().engineStatus?.beat - beat) < .00001, beat);
  };
  await page.getByRole('button', { name: 'Live', exact: true }).click();
  assert.equal(await page.getByRole('combobox', { name: 'Launch quantization' }).inputValue(), '4');
  await seekStopped(1.25);
  await page.getByRole('button', { name: 'Launch Bass A on Bass', exact: true }).click();
  await page.waitForFunction(() => window.__editor.getState().engineStatus?.sequencing?.lanes.seq?.queued?.patternId === 'a');
  assert.equal((await lane()).queued.start, 4);
  await page.locator('.lane-status[data-state="Queued"]').filter({ hasText: /Launch in \d+ beats?/ }).first().waitFor({ timeout: 1500 });
  assert.notEqual((await lane()).mode, 1);
  await page.waitForFunction(() => window.__editor.getState().engineStatus?.sequencing?.lanes.seq?.mode === 1);
  atBar((await lane()).start);

  await seekStopped(5.25);
  await page.getByRole('button', { name: 'Select Bass B on Bass', exact: true }).dblclick();
  const editor = page.getByRole('region', { name: 'Sequencer editor', exact: true });
  await editor.getByRole('button', { name: 'Preview pattern', exact: true }).click();
  await page.waitForFunction(() => window.__editor.getState().engineStatus?.sequencing?.lanes.seq?.queued?.patternId === 'b');
  assert.equal((await lane()).queued.start, 8);
  assert.notEqual((await lane()).mode, 1);
  await page.waitForFunction(() => window.__editor.getState().engineStatus?.sequencing?.lanes.seq?.patternId === 'b');
  atBar((await lane()).start);
  // A vertical SVG stroke has a zero-width bounding box in Playwright.
  const marker = editor.locator('.overview-track .preview-marker');
  await marker.waitFor({ state: 'attached' });
  assert.notEqual(await marker.evaluate(el => getComputedStyle(el).stroke), 'none');
  await page.waitForFunction(path => document.querySelector('.overview-track .preview-marker')?.getAttribute('d') !== path, await marker.getAttribute('d'));
  await editor.getByRole('button', { name: 'Close editor', exact: true }).click();

  await seekStopped(1.25);
  const record = page.getByRole('button', { name: 'Record MIDI in Bass, scene 3', exact: true });
  await record.click();
  const cancel = page.getByRole('button', { name: 'Cancel queued recording in Bass, scene 3', exact: true });
  await cancel.waitFor();
  assert.match(await cancel.textContent(), /Next bar/);
  await cancel.click();
  await page.waitForFunction(() => !window.__editor.getState().sequenceBusy && window.__editor.getState().engineStatus?.sequencing?.take?.state === 'ready');
  assert.equal(await page.evaluate(() => window.__editor.getState().document.nodes.find(n => n.id === 'seq').data.patterns.length), 2);

  await seekStopped(1.25);
  await record.click(); await cancel.waitFor();
  // Notes well before the downbeat grace window are for audition only.
  await page.evaluate(async () => { const s = window.__editor.getState(); await s.sendNote('keys', 60, true); await s.sendNote('keys', 60, false); });
  await page.waitForFunction(() => window.__editor.getState().engineStatus?.sequencing?.take?.state === 'recording');
  const captureBeat = await page.evaluate(() => window.__editor.getState().engineStatus.beat);
  assert.ok(captureBeat >= 4 && captureBeat < 5);
  await page.evaluate(() => window.__editor.getState().sendNote('keys', 67, true));
  await page.waitForTimeout(120);
  await page.evaluate(() => window.__editor.getState().sendNote('keys', 67, false));
  // Independently queue a second lane on beat 8. Manual launch preferences
  // must not shift the recorded loop away from this downbeat.
  await page.getByRole('button', { name: 'Launch Rise on Filter', exact: true }).click();
  await page.getByRole('combobox', { name: 'Launch quantization' }).selectOption('0');
  await page.getByRole('button', { name: 'Finish recording in Bass, scene 3', exact: true }).click();
  await page.waitForFunction(() => !window.__editor.getState().sequenceBusy && window.__editor.getState().document.nodes.find(n => n.id === 'seq').data.patterns.length === 3);
  const recorded = await page.evaluate(() => window.__editor.getState().document.nodes.find(n => n.id === 'seq').data.patterns.at(-1));
  assert.deepEqual(recorded.notes.map(n => n.note), [67]);
  assert.equal(recorded.length, 4);
  await page.waitForFunction(id => {
    const lanes = window.__editor.getState().engineStatus?.sequencing?.lanes;
    return lanes?.seq?.patternId === id && lanes?.motion?.patternId === 'rise';
  }, recorded.id);
  const { seq, motion } = await page.evaluate(() => window.__editor.getState().engineStatus.sequencing.lanes);
  assert.equal(seq.mode, 1);
  assert.equal(seq.queued, undefined);
  assert.ok(Math.abs(motion.start - 8) < .0001);
  assert.equal(seq.start, motion.start, 'The recorded loop must start on the same sample as the other lane');
  assert.equal(await page.evaluate(() => window.__editor.getState().lastError), null);

  await page.getByRole('button', { name: 'Arrange', exact: true }).click();
  await seekStopped(1.25);
  const recordLane = page.getByRole('button', { name: 'Record MIDI on Bass in Arrange', exact: true });
  assert.equal(await page.getByRole('button', { name: 'Record MIDI on Filter in Arrange', exact: true }).count(), 0);
  await recordLane.click();
  await page.getByRole('button', { name: 'Cancel queued recording on Bass in Arrange', exact: true }).click();
  await page.waitForFunction(() => !window.__editor.getState().sequenceBusy);
  const readBank = () => page.evaluate(() => window.__editor.getState().document.nodes.find(n => n.id === 'seq').data);
  const before = await readBank();
  assert.equal(before.patterns.length, 3);
  assert.equal(before.clips.length, 0);
  await seekStopped(4);
  await page.getByRole('button', { name: 'Record pattern', exact: true }).click();
  assert.equal(await page.evaluate(() => window.__editor.getState().playing), false);
  await page.getByRole('button', { name: 'Disarm recording', exact: true }).click();
  // The keyboard can reach the renderer just before an immediate start.
  await recordLane.evaluate(async button => {
    await window.__editor.getState().sendControlMidi(0x5c4192);
    button.click();
  });
  const finish = page.getByRole('button', { name: 'Finish recording on Bass in Arrange', exact: true });
  await finish.waitFor();
  await page.waitForTimeout(100);
  await page.evaluate(() => window.__editor.getState().sendControlMidi(0x004182));
  await finish.click();
  await page.locator('.arrangement-clip.selected').waitFor();
  const after = await readBank();
  assert.equal(after.patterns.length, 4);
  assert.deepEqual(after.slots, before.slots);
  assert.equal(after.clips.length, 1);
  assert.equal(after.clips[0].pattern, after.patterns.at(-1).id);
  assert.equal(after.clips[0].beat, 4);
  assert.equal(after.clips[0].length, 4);
  assert.equal(after.patterns.at(-1).notes[0].note, 65);
  assert.equal(after.patterns.at(-1).notes[0].beat, 0);
  assert.ok(after.patterns.at(-1).notes[0].duration > .1);
  assert.equal((await lane())?.mode ?? 0, 0);
  await page.getByRole('button', { name: 'Undo', exact: true }).click();
  await page.waitForFunction(() => !window.__editor.getState().document.nodes.find(n => n.id === 'seq').data.clips.length);
  assert.deepEqual(await readBank(), before);
  await page.getByRole('button', { name: 'Live', exact: true }).click();
  await page.evaluate(async saved => { const s = window.__editor.getState(); await s.stop(); await s.loadDocument(saved); await s.seek(0); }, saved);
};
