const assert = require('node:assert/strict');
const path = require('node:path');

module.exports = async (page, artifacts) => {
  const pattern = { id: 'notes', name: 'Phrase', length: 4, loop: true, notes: [{ beat: 0, duration: 1, note: 60, velocity: 90, channel: 0 }] };
  const curve = { id: 'curve', name: 'Sweep', length: 4, loop: true, interpolation: 'linear', points: [{ beat: 0, values: [0] }, { beat: 2, values: [.5] }, { beat: 4, values: [1] }] };
  await page.evaluate(async ({ pattern, curve }) => {
    const s = window.__editor.getState();
    await s.stop();
    await s.loadDocument(JSON.stringify({ operations: [
      { op: 'node.create', id: 'lead-a', type: 'sequencer', name: 'A Lead', data: { patterns: [pattern], slots: ['notes'], clips: [{ id: 'a0', pattern: 'notes', beat: 4, length: 4 }, { id: 'a1', pattern: 'notes', beat: 12, length: 4 }] } },
      { op: 'node.create', id: 'lead-b', type: 'sequencer', name: 'B Lead', data: { patterns: [pattern], slots: ['notes'], clips: [{ id: 'b0', pattern: 'notes', beat: 4, length: 4 }] } },
      { op: 'node.create', id: 'curve-lane', type: 'automation', name: 'C Motion', data: { patterns: [curve, { ...curve, id: 'other', name: 'Other curve' }], slots: ['curve'], clips: [{ id: 'c0', pattern: 'curve', beat: 0, length: 8, offset: 2, loop: true }, { id: 'c1', pattern: 'curve', beat: 12, length: 4 }], idle: [0] } },
    ] }));
  }, { pattern, curve });
  await page.getByRole('button', { name: 'Arrange', exact: true }).click();
  const timeline = page.getByLabel('Arrangement timeline', { exact: true });
  const track = id => page.locator(`[data-lane="${id}"]`), clip = id => page.locator(`[data-clip="${id}"]`);
  const bank = id => page.evaluate(id => window.__editor.getState().document.nodes.find(n => n.id === id).data, id);
  const waitBeats = (id, beats) => page.waitForFunction(({ id, beats }) => JSON.stringify(window.__editor.getState().document.nodes.find(n => n.id === id).data.clips.map(c => c.beat)) === JSON.stringify(beats), { id, beats });
  const undo = () => page.evaluate(() => window.__editor.getState().undo());
  const zoom = () => page.locator('input[aria-label="Timeline zoom"]').evaluate(el => 2 ** Number(el.value));
  const setZoom = value => page.getByRole('slider', { name: 'Timeline zoom' }).evaluate((el, value) => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set.call(el, Math.log2(value));
    el.dispatchEvent(new Event('input', { bubbles: true }));
  }, value);
  const button = name => page.getByRole('button', { name, exact: true });
  await page.setViewportSize({ width: 390, height: 844 });
  const shortcuts = page.getByLabel('Timeline shortcuts', { exact: true });
  await shortcuts.click();
  const help = await timeline.locator('.pattern-menu-panel').boundingBox();
  assert.ok(help.x >= 0 && help.x + help.width <= 390 && help.height > 100);
  await shortcuts.press('Escape');
  assert.equal(await timeline.locator('.pattern-menu-panel').isVisible(), false);
  await button('Patterns').click();
  const search = page.getByLabel('Search patterns and lanes');
  await search.fill('a lead phra');
  assert.equal(await page.locator('.library-pattern').count(), 1);
  await search.press('Enter');
  await search.waitFor({ state: 'hidden', timeout: 3000 });
  assert.ok((await track('lead-a').boundingBox()).x < 120, 'Compact layout preserves the timeline width');
  await page.evaluate(() => window.__editor.getState().seek(1));
  await page.waitForFunction(() => window.__editor.getState().engineStatus.beat === 1);
  await button('Place in next gap').click();
  await waitBeats('lead-a', [4, 8, 12]);
  assert.equal(await page.locator('.arrangement-clip.selected').getAttribute('aria-label'), 'Phrase, beat 8, length 4');
  await button('Edit pattern').click();
  const piano = page.locator('.piano-roll');
  await piano.waitFor();
  await button('Zoom in on time').click();
  assert.equal(await piano.getAttribute('data-view-span'), '2');
  await page.getByLabel('Scroll pattern').press('End');
  assert.equal(await piano.getAttribute('data-view-start'), '2');
  await button('View higher octave').click();
  await page.getByLabel('Note properties', { exact: true }).click();
  const panel = await page.locator('.pattern-menu[open] .pattern-menu-panel').boundingBox();
  assert.ok(panel.x >= 0 && panel.x + panel.width <= 390, 'Note controls fit the screen');
  await page.keyboard.press('Escape');
  await button('Close editor').click();
  assert.deepEqual((await bank('lead-a')).patterns[0].notes, pattern.notes);
  await undo(); await waitBeats('lead-a', [4, 12]);
  // Ordinary arrangement playback, without launching a Live preview.
  await clip('a0').dblclick();
  await piano.waitFor();
  await page.evaluate(async () => { const s = window.__editor.getState(); await s.seek(4.5); await s.play(); });
  await page.waitForFunction(() => {
    const beat = window.__editor.getState().engineStatus.beat;
    const markers = document.querySelectorAll('.pattern-playhead');
    return markers.length === 2 && [...markers].every(el => Math.abs(Number(el.dataset.position) - (beat - 4)) < .01);
  });
  await page.evaluate(() => window.__editor.getState().stop());
  await page.waitForFunction(() => !document.querySelector('.pattern-playhead'));
  await button('Close editor').click();
  await page.evaluate(() => window.__editor.getState().seek(1));
  await button('Fit track').click();
  await page.setViewportSize({ width: 1600, height: 1000 });
  await page.waitForFunction(() => {
    const el = document.querySelector('.timeline-scroll');
    return Math.abs(el.clientWidth - 150 - document.querySelector('[data-lane]').getBoundingClientRect().width) <= 1;
  });
  await setZoom(24);
  await clip('a0').click(); await clip('a1').click({ modifiers: ['Shift'] });
  assert.equal(await page.locator('.arrangement-clip.selected').count(), 2);
  await clip('a1').press('ArrowRight'); await waitBeats('lead-a', [5, 13]);
  await clip('a1').press('Control+d'); await waitBeats('lead-a', [5, 13, 17, 25]);
  await undo(); await waitBeats('lead-a', [5, 13]);
  await undo(); await waitBeats('lead-a', [4, 12]);

  // Box-select across both note lanes, then move and copy the whole selection.
  const a = await track('lead-a').boundingBox(), b = await track('lead-b').boundingBox();
  await page.mouse.move(a.x + 1, a.y + 1); await page.mouse.down();
  await page.mouse.move(a.x + 17 * 24, b.y + 43, { steps: 10 }); await page.mouse.up();
  assert.equal(await page.locator('.arrangement-clip.selected').count(), 3);
  await clip('a0').dragTo(track('lead-a'), { sourcePosition: { x: 24, y: 15 }, targetPosition: { x: 9 * 24, y: 22 } });
  await waitBeats('lead-a', [8, 16]); await waitBeats('lead-b', [8]);
  await page.keyboard.down('Control');
  await clip('a0').dragTo(track('lead-a'), { sourcePosition: { x: 24, y: 15 }, targetPosition: { x: 21 * 24, y: 22 } });
  await page.keyboard.up('Control');
  await waitBeats('lead-a', [8, 16, 20, 28]); await waitBeats('lead-b', [8, 20]);
  assert.equal(await page.locator('.arrangement-clip.selected').count(), 3);
  await page.getByRole('button', { name: 'Delete selection', exact: true }).click();
  await waitBeats('lead-a', [8, 16]); await waitBeats('lead-b', [8]);
  await undo(); await waitBeats('lead-a', [8, 16, 20, 28]);
  await timeline.focus(); await page.keyboard.press('Control+a');
  assert.equal(await page.locator('.arrangement-clip.selected').count(), 8);
  await page.keyboard.press('Delete'); await waitBeats('lead-a', []); await waitBeats('curve-lane', []);
  await undo(); await waitBeats('lead-a', [8, 16, 20, 28]);
  await timeline.focus(); await page.keyboard.press('Escape');

  // Give the three lanes less room so the wheel can scroll over a clip and the ruler.
  await setZoom(48);
  await timeline.evaluate(el => { el.style.maxHeight = '150px'; el.scrollLeft = 200; });
  const bounds = await timeline.boundingBox(), cursor = 500;
  const beforeZoom = await zoom(), beforeScroll = await timeline.evaluate(el => el.scrollLeft);
  await clip('a0').hover(); await page.mouse.wheel(0, 120);
  await page.waitForFunction(() => document.querySelector('.timeline-scroll').scrollTop > 0);
  assert.equal(await zoom(), beforeZoom);
  await page.mouse.move(bounds.x + cursor, bounds.y + 12); await page.mouse.wheel(0, -120);
  await page.waitForFunction(() => document.querySelector('.timeline-scroll').scrollTop === 0);
  assert.equal(await zoom(), beforeZoom);
  assert.equal(await timeline.evaluate(el => el.scrollLeft), beforeScroll);
  await timeline.evaluate(el => { el.style.maxHeight = ''; });

  // Ctrl-wheel zooms around the pointer. Shift-wheel pans.
  await page.keyboard.down('Control'); await page.mouse.wheel(0, -120); await page.keyboard.up('Control');
  await page.waitForFunction(old => 2 ** Number(document.querySelector('[aria-label="Timeline zoom"]').value) > old, beforeZoom);
  const afterZoom = await zoom(), afterScroll = await timeline.evaluate(el => el.scrollLeft);
  assert.ok(Math.abs((beforeScroll + cursor - 150) / beforeZoom - (afterScroll + cursor - 150) / afterZoom) < .03);
  await page.keyboard.down('Shift'); await page.mouse.wheel(0, 160); await page.keyboard.up('Shift');
  await page.waitForFunction(old => document.querySelector('.timeline-scroll').scrollLeft > old, afterScroll);
  assert.equal(await zoom(), afterZoom);
  await page.getByRole('button', { name: 'Fit track', exact: true }).click();
  await page.waitForFunction(() => { const el = document.querySelector('.timeline-scroll'); return el.scrollLeft === 0 && el.scrollWidth <= el.clientWidth + 1; });

  // Editing stays inside Arrange, saves shared pattern data and undoes one drag.
  await clip('c0').dblclick();
  const inline = page.getByRole('region', { name: 'Automation lane editor: Sweep', exact: true });
  await inline.waitFor();
  assert.equal(await page.getByRole('main', { name: 'Arrangement sequencer' }).isVisible(), true);
  assert.equal(await page.evaluate(() => window.__editor.getState().patternNode), null);
  await inline.getByLabel('Interpolation', { exact: true }).selectOption('hold');
  await page.waitForFunction(() => window.__editor.getState().document.nodes.find(n => n.id === 'curve-lane').data.patterns[0].interpolation === 'hold');
  const svg = inline.getByRole('application', { name: 'Automation curve editor' });
  await svg.scrollIntoViewIfNeeded();
  const aligned = async (id, beat, length) => {
    // Measure one frame. A wheel zoom can still be moving the scroll origin
    // between separate Playwright boundingBox calls.
    const { box, anchor, lane, scale } = await svg.evaluate((el, id) => {
      const bounds = node => { const { x, width } = node.getBoundingClientRect(); return { x, width }; };
      return {
        box: bounds(el), anchor: bounds(document.querySelector(`[data-clip="${id}"]`)),
        lane: bounds(document.querySelector('[data-lane="curve-lane"]')),
        scale: 2 ** Number(document.querySelector('input[aria-label="Timeline zoom"]').value),
      };
    }, id);
    assert.ok(Math.abs(box.x - anchor.x) < 1 && Math.abs(box.width - anchor.width) < 1, 'Expanded curve matches the clip');
    assert.ok(Math.abs(box.x - lane.x - beat * scale) < 1 && Math.abs(box.width - length * scale) < 1, 'Curve keeps the timeline origin and scale');
  };
  await aligned('c0', 0, 8);
  const repeated = svg.locator('[data-point="1"][data-cycle="1"]');
  const point = await repeated.boundingBox(), original = (await bank('curve-lane')).patterns[0].points;
  assert.ok(Math.abs(point.x + point.width / 2 - (await svg.boundingBox()).x - 4 * await zoom()) < 1, 'Offset and repeat place beat 2 at song beat 4');
  await page.mouse.move(point.x + point.width / 2, point.y + point.height / 2); await page.mouse.down();
  await page.mouse.move(point.x + point.width / 2, point.y - 35, { steps: 10 }); await page.mouse.up();
  await page.waitForFunction(() => window.__editor.getState().document.nodes.find(n => n.id === 'curve-lane').data.patterns[0].points[1].values[0] > .5);
  assert.deepEqual((await bank('curve-lane')).clips.map(c => c.pattern), ['curve', 'curve']);
  // The document update arrives before the save response enables Undo.
  await inline.getByText('Saving curve…', { exact: true }).waitFor({ state: 'hidden' });
  await svg.press('Control+z');
  await page.waitForFunction(points => JSON.stringify(window.__editor.getState().document.nodes.find(n => n.id === 'curve-lane').data.patterns[0].points) === JSON.stringify(points), original);
  // Cancel a point gesture, then add and delete a point without deleting clips.
  const cancelPoint = await repeated.boundingBox();
  await page.mouse.move(cancelPoint.x + 6, cancelPoint.y + 6); await page.mouse.down();
  await page.mouse.move(cancelPoint.x + 6, cancelPoint.y - 20, { steps: 4 });
  await page.keyboard.press('Escape'); await page.mouse.up();
  assert.deepEqual((await bank('curve-lane')).patterns[0].points, original);
  const svgBounds = await svg.boundingBox();
  await svg.dblclick({ position: { x: svgBounds.width * 5 / 8, y: 100 } });
  await page.waitForFunction(() => window.__editor.getState().document.nodes.find(n => n.id === 'curve-lane').data.patterns[0].points.length === 4);
  assert.equal((await bank('curve-lane')).patterns[0].points[2].beat, 3, 'Song beat 5 maps into the second repeat');
  await inline.getByText('Saving curve…', { exact: true }).waitFor({ state: 'hidden' });
  await svg.press('Delete');
  await page.waitForFunction(() => window.__editor.getState().document.nodes.find(n => n.id === 'curve-lane').data.patterns[0].points.length === 3);
  assert.equal((await bank('curve-lane')).clips.length, 2);
  await inline.getByLabel('Automation output channels').selectOption('2');
  await page.waitForFunction(() => window.__editor.getState().document.nodes.find(n => n.id === 'curve-lane').data.idle.length === 2);
  assert.ok((await bank('curve-lane')).patterns.every(p => p.points.every(p => p.values.length === 2)));
  const leftValue = inline.getByLabel('Left value', { exact: true });
  await leftValue.fill('0.875'); await leftValue.press('Escape');
  assert.equal((await bank('curve-lane')).patterns[0].points[1].values[0], .5);
  await leftValue.fill('0.625'); await leftValue.press('Enter');
  await page.waitForFunction(() => window.__editor.getState().document.nodes.find(n => n.id === 'curve-lane').data.patterns[0].points[1].values[0] === .625);
  await setZoom(96);
  await aligned('c0', 0, 8);
  await page.getByLabel('Arrangement snap', { exact: true }).selectOption('0.25');
  await svg.hover({ position: { x: 5.24 * 96, y: 80 } });
  await inline.getByText('Song 5.25', { exact: true }).waitFor();
  await page.evaluate(async () => { const s = window.__editor.getState(); await s.seek(1); await s.play(); });
  await page.waitForFunction(() => {
    const marker = document.querySelector('.automation-track .arrangement-playhead.playing');
    const song = document.querySelector('[data-lane="curve-lane"] .arrangement-playhead');
    return marker && Math.abs(marker.getBoundingClientRect().x - song.getBoundingClientRect().x) < 1;
  });
  await page.screenshot({ path: path.join(artifacts, 'inline-automation.png') });
  await page.evaluate(() => window.__editor.getState().stop());
  await setZoom(48);
  await clip('c1').dblclick();
  await aligned('c1', 12, 4);
  await setZoom(96);
  await timeline.evaluate(el => { el.scrollLeft = 600; });
  await aligned('c1', 12, 4);
  await svg.hover();
  await page.keyboard.down('Control'); await page.mouse.wheel(0, -120); await page.keyboard.up('Control');
  await page.waitForFunction(() => 2 ** Number(document.querySelector('[aria-label="Timeline zoom"]').value) > 96);
  await aligned('c1', 12, 4);
  await page.setViewportSize({ width: 390, height: 844 });
  await clip('c1').scrollIntoViewIfNeeded();
  await aligned('c1', 12, 4);
  await page.screenshot({ path: path.join(artifacts, 'inline-automation-mobile.png') });
  await inline.getByRole('button', { name: 'Collapse automation lane C Motion' }).click();
  await inline.waitFor({ state: 'hidden' });

  // A million-beat song still fits, including after resizing the viewport.
  await page.evaluate(async () => {
    const s = window.__editor.getState(), node = s.document.nodes.find(n => n.id === 'lead-a');
    await s.setNodeData(node.id, { ...node.data, clips: [...node.data.clips, { id: 'far', pattern: 'notes', beat: 999996, length: 4 }] });
  });
  await page.setViewportSize({ width: 900, height: 700 });
  await page.getByRole('button', { name: 'Fit track', exact: true }).click();
  await page.waitForFunction(() => { const el = document.querySelector('.timeline-scroll'); return el.scrollWidth <= el.clientWidth + 1; });
  assert.ok(await zoom() < .001);
  const fitted = await zoom(), timelineBox = await timeline.boundingBox();
  await page.mouse.move(timelineBox.x + 200, timelineBox.y + 12);
  await page.keyboard.down('Control'); await page.mouse.wheel(0, 120); await page.keyboard.up('Control');
  await page.waitForFunction(old => 2 ** Number(document.querySelector('[aria-label="Timeline zoom"]').value) < old, fitted);
  const far = await clip('far').boundingBox();
  assert.ok(far.x + far.width <= timelineBox.x + timelineBox.width + 1);
  await page.screenshot({ path: path.join(artifacts, 'full-track-zoom.png') });

  // The independent Live editor remains available with the saved curve.
  await page.getByRole('button', { name: 'Live', exact: true }).click();
  await page.getByRole('button', { name: 'Select Sweep on C Motion', exact: true }).dblclick();
  const liveEditor = page.getByRole('region', { name: 'Automation editor', exact: true });
  await liveEditor.waitFor();
  assert.equal(await liveEditor.getByLabel('Interpolation', { exact: true }).inputValue(), 'hold');
  assert.equal(await liveEditor.getByLabel('Automation output channels').inputValue(), '2');
  await liveEditor.getByRole('button', { name: 'Close editor', exact: true }).click();
  await page.setViewportSize({ width: 1600, height: 1000 });
};
