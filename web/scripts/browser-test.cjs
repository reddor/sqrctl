// Browser regression suite against the actual WASM engine and AudioWorklet.
const { spawn } = require('node:child_process');
const http = require('node:http');
const path = require('node:path');
const fs = require('node:fs/promises');
const assert = require('node:assert/strict');
const { chromium } = require('playwright');
const webRoot = path.resolve(__dirname, '..');
const url = process.env.SQRCTL_TEST_URL || 'http://127.0.0.1:5209';
const key = 'org.example.editor';
const position = (x, y) => ({ [key]: { position: [x, y] } });
const fixture = { operations: [
  { op: 'node.create', id: 'osc', type: 'oscillator', parameters: { amplitude: [0.05] }, metadata: position(100, 180) },
  { op: 'node.create', id: 'gain', type: 'gain', parameters: { gain: [1, 0.5] }, metadata: { ...position(480, 180), custom: { keep: true } } },
  { op: 'node.create', id: 'gain2', type: 'gain', metadata: position(860, 180) },
  { op: 'node.create', id: 'out', type: 'audio.output', metadata: position(1240, 180) },
  { op: 'node.create', id: 'mod', type: 'constant', parameters: { value: [0.2] }, metadata: position(100, 340) },
  { op: 'node.create', id: 'out2', type: 'audio.output', metadata: position(1240, 340) },
  { op: 'node.create', id: 'seq', type: 'sequencer', data: { notes: [60, 64] }, metadata: position(100, 540) },
  { op: 'node.create', id: 'transpose', type: 'midi.transpose', metadata: position(480, 540) },
  { op: 'node.create', id: 'midiout', type: 'midi.output', metadata: position(860, 540) },
  { op: 'connect', from: 'osc', output: 'out', to: 'gain', input: 'in' },
  { op: 'connect', from: 'gain', output: 'out', to: 'gain2', input: 'in' },
  { op: 'connect', from: 'mod', output: 'out', to: 'gain2', input: 'gain' },
  { op: 'connect', from: 'gain2', output: 'out', to: 'out', input: 'in' },
  { op: 'connect', from: 'gain2', output: 'out', to: 'out2', input: 'in' },
  { op: 'connect', from: 'seq', output: 'out', to: 'transpose', input: 'in' },
  { op: 'connect', from: 'transpose', output: 'out', to: 'midiout', input: 'in' },
] };

(async () => {
  let server, browser, page, log = '';
  if (!process.env.SQRCTL_TEST_URL) {
    server = spawn(process.execPath, [path.join(webRoot, 'node_modules/vite/bin/vite.js'), '--port', '5209', '--strictPort'], { cwd: webRoot, windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'] });
    server.stdout.on('data', (data) => { log += data; });
    server.stderr.on('data', (data) => { log += data; });
  }
  const checks = [];
  try {
    for (let i = 0; i < 60; i++) {
      const ready = await new Promise((resolve) => http.get(url, (res) => { res.resume(); resolve(res.statusCode === 200); }).on('error', () => resolve(false)));
      if (ready) break;
      await new Promise((resolve) => setTimeout(resolve, 250));
    }
    browser = await chromium.launch({ headless: true, executablePath: process.env.SQRCTL_BROWSER || undefined, args: ['--autoplay-policy=no-user-gesture-required'] });
    page = await browser.newPage({ viewport: { width: 1800, height: 1100 } });
    const errors = [];
    page.on('pageerror', (error) => errors.push(error.message));
    await page.goto(url);
    await page.waitForFunction(() => window.__editor?.getState().document?.nodes.some((n) => n.type === 'audio.output'), null, { timeout: 40000 });
    await page.evaluate(async (data) => {
      const s = window.__editor.getState();
      await s.deleteSelection(s.document.nodes.filter((n) => n.id !== 'root').map((n) => n.id));
      await s.loadDocument(JSON.stringify(data));
    }, fixture);
    await page.waitForSelector('[data-id="gain"]');
    await page.getByRole('button', { name: /fit view/i }).click();
    const head = (id) => page.locator(`.react-flow__node[data-id="${id}"] .head`);
    const doc = () => page.evaluate(() => window.__editor.getState().document);
    const waitSelected = (ids) => page.waitForFunction((expected) => {
      const actual = window.__editor.getState().selectedIds;
      return actual.length === expected.length && expected.every((id) => actual.includes(id));
    }, ids);
    const assertHealthy = async () => assert.equal(await page.evaluate(() => window.__editor.getState().lastError), null);

    const oscBox = await page.locator('[data-id="osc"]').boundingBox();
    const modBox = await page.locator('[data-id="mod"]').boundingBox();
    await page.mouse.move(oscBox.x - 12, oscBox.y - 12); await page.mouse.down();
    await page.mouse.move(modBox.x + modBox.width + 12, modBox.y + modBox.height + 12, { steps: 10 }); await page.mouse.up();
    await waitSelected(['osc', 'mod']);
    const beforeMultiDrag = await doc();
    await page.mouse.move(oscBox.x + 30, oscBox.y + 12); await page.mouse.down();
    await page.mouse.move(oscBox.x + 55, oscBox.y + 37, { steps: 8 }); await page.mouse.up();
    await page.waitForFunction((old) => window.__editor.getState().document.nodes.find((n) => n.id === 'osc').metadata['org.example.editor'].position[0] !== old, beforeMultiDrag.nodes.find((n) => n.id === 'osc').metadata[key].position[0]);
    const afterMultiDrag = await doc();
    const deltas = ['osc', 'mod'].map((id) => afterMultiDrag.nodes.find((n) => n.id === id).metadata[key].position.map((v, i) => v - beforeMultiDrag.nodes.find((n) => n.id === id).metadata[key].position[i]));
    assert.ok(deltas[0].every((v, i) => Math.abs(v - deltas[1][i]) < 0.01));
    await page.locator('.graph-canvas').press('Escape');
    checks.push('box selection and dragging multiple selected nodes together');

    await head('gain').click();
    await page.getByRole('textbox', { name: 'gain step', exact: true }).fill('0.25');
    await page.getByRole('spinbutton', { name: 'gain minimum', exact: true }).fill('-2');
    await page.getByRole('spinbutton', { name: 'gain maximum', exact: true }).fill('3');
    await page.getByRole('form', { name: 'gain slider range', exact: true }).getByRole('button', { name: 'Apply range' }).click();
    await page.waitForFunction(() => window.__editor.getState().document.nodes.find((n) => n.id === 'gain').metadata['org.example.editor']?.sliders?.gain?.min === -2);
    const slider = page.locator('[data-id="gain"]').getByRole('slider', { name: 'gain channel 1', exact: true });
    const nodeBefore = (await doc()).nodes.find((n) => n.id === 'gain');
    const sliderBox = await slider.boundingBox();
    await page.mouse.move(sliderBox.x + sliderBox.width * 0.6, sliderBox.y + sliderBox.height / 2);
    await page.mouse.down();
    await page.mouse.move(sliderBox.x + sliderBox.width * 0.85, sliderBox.y + sliderBox.height / 2, { steps: 8 });
    await page.mouse.up();
    await page.waitForFunction(() => window.__editor.getState().document.nodes.find((n) => n.id === 'gain').parameters.gain[0] > 1.5);
    const updatedSliderBox = await slider.boundingBox();
    assert.ok(Math.abs(updatedSliderBox.y - sliderBox.y) < 1, 'Tuning must not move the slider row');
    assert.ok(Math.abs(updatedSliderBox.width - sliderBox.width) < 1, 'Readout changes must not resize the slider');
    await page.mouse.click(updatedSliderBox.x + updatedSliderBox.width * 0.2, updatedSliderBox.y + updatedSliderBox.height / 2);
    await page.waitForFunction(() => window.__editor.getState().document.nodes.find((n) => n.id === 'gain').parameters.gain[0] < 0);
    const tuned = (await doc()).nodes.find((n) => n.id === 'gain');
    assert.equal(tuned.parameters.gain[1], 0.5);
    assert.deepEqual(tuned.metadata[key].position, nodeBefore.metadata[key].position);
    assert.equal(await slider.getAttribute('min'), '-2'); assert.equal(await slider.getAttribute('max'), '3');
    await waitSelected(['gain']);
    await page.getByRole('spinbutton', { name: 'gain value channel 1', exact: true }).fill('-1.25');
    await page.getByRole('spinbutton', { name: 'gain value channel 1', exact: true }).press('Enter');
    await page.waitForFunction(() => window.__editor.getState().document.nodes.find((n) => n.id === 'gain').parameters.gain[0] === -1.25);
    checks.push('slider drag, fixed min/max/step, channel preservation, numeric entry and stable selection');

    const minimum = page.getByRole('spinbutton', { name: 'gain minimum', exact: true });
    await minimum.fill('10');
    await page.getByRole('form', { name: 'gain slider range', exact: true }).getByRole('button', { name: 'Apply range' }).click();
    assert.match(await page.getByRole('alert').innerText(), /minimum below/);
    assert.equal(await slider.getAttribute('min'), '-2');
    const textField = page.locator('.properties input').first();
    await textField.focus();
    await textField.press('Control+a');
    await waitSelected(['gain']);
    const beforeTyping = (await doc()).nodes.length;
    await textField.press('Control+v');
    assert.equal((await doc()).nodes.length, beforeTyping);
    checks.push('invalid slider ranges rejected and graph shortcuts leave text fields alone');

    await head('gain').click();
    await head('gain2').click({ modifiers: ['Shift'] });
    await waitSelected(['gain', 'gain2']);
    // A parameter subscription event must not discard the multi-selection.
    await page.evaluate(() => window.__editor.getState().setParameter('osc', 'frequency', [330]));
    await waitSelected(['gain', 'gain2']);
    await head('gain2').click({ button: 'right' });
    await page.getByRole('menuitem', { name: /Group selection/ }).click();
    await page.waitForFunction(() => window.__editor.getState().document.nodes.some((n) => n.type === 'group' && n.id !== 'root'));
    let grouped = await doc();
    const group = grouped.nodes.find((n) => n.type === 'group' && n.id !== 'root');
    assert.equal(grouped.nodes.find((n) => n.id === 'gain').parent, group.id);
    assert.equal(grouped.nodes.filter((n) => n.parent === group.id && n.type === 'group.input').length, 2);
    assert.equal(grouped.nodes.filter((n) => n.parent === group.id && n.type === 'group.output').length, 1);
    assert.equal(grouped.connections.filter((e) => e.from === group.id).length, 2);
    assert.deepEqual(grouped.nodes.find((n) => n.id === 'gain').metadata.custom, { keep: true });
    await assertHealthy();
    checks.push('Shift multi-select, context menu grouping, real engine accepts signal boundary rewiring and fan-out');

    await page.getByRole('button', { name: /fit view/i }).click();
    await head('gain').click();
    await waitSelected(['gain']);
    await page.locator(`[data-id="${group.id}"] .group-title`).click();
    await waitSelected([group.id]);
    await page.locator('.graph-canvas').press('Control+c');
    await page.locator('.graph-canvas').press('Control+v');
    await page.waitForFunction(() => window.__editor.getState().document.nodes.filter((n) => n.type === 'group' && n.id !== 'root').length === 2);
    const pasted = await doc();
    const copiedGroup = pasted.nodes.find((n) => n.type === 'group' && n.id !== 'root' && n.id !== group.id);
    assert.equal(pasted.nodes.filter((n) => n.parent === copiedGroup.id).length, 5);
    const copiedGain = pasted.nodes.find((n) => n.parent === copiedGroup.id && n.parameters.gain?.[0] === -1.25);
    assert.deepEqual(copiedGain.metadata[key].sliders.gain, { min: -2, max: 3, step: 0.25 });
    assert.equal(pasted.connections.filter((e) => e.from === copiedGroup.id || e.to === copiedGroup.id).length, 0);
    await waitSelected([copiedGroup.id]);
    await page.locator('.graph-canvas').press('Delete');
    await page.waitForFunction((id) => !window.__editor.getState().document.nodes.some((n) => n.id === id || n.parent === id), copiedGroup.id);
    await assertHealthy();
    checks.push('copy/paste keeps group children, internal wires, settings; deleting a group deletes descendants atomically');

    // Move a group from its title and verify every child receives the same delta.
    await page.getByRole('button', { name: /fit view/i }).click();
    const title = page.locator(`[data-id="${group.id}"] .group-title`);
    const titleBox = await title.boundingBox();
    const beforeMove = await doc();
    await page.mouse.move(titleBox.x + 20, titleBox.y + 8); await page.mouse.down();
    await page.mouse.move(titleBox.x + 90, titleBox.y + 58, { steps: 8 }); await page.mouse.up();
    await page.waitForFunction((old) => window.__editor.getState().document.nodes.find((n) => n.id === 'gain').metadata['org.example.editor'].position[0] !== old, beforeMove.nodes.find((n) => n.id === 'gain').metadata[key].position[0]);
    const moved = await doc();
    const delta = moved.nodes.find((n) => n.id === group.id).metadata[key].position.map((v, i) => v - beforeMove.nodes.find((n) => n.id === group.id).metadata[key].position[i]);
    for (const old of beforeMove.nodes.filter((n) => n.parent === group.id)) {
      const now = moved.nodes.find((n) => n.id === old.id);
      for (let i = 0; i < 2; i++) assert.ok(Math.abs(now.metadata[key].position[i] - old.metadata[key].position[i] - delta[i]) < 0.01);
    }
    assert.deepEqual(moved.nodes.find((n) => n.id === 'gain').metadata[key].sliders.gain, { min: -2, max: 3, step: 0.25 });
    checks.push('group dragging moves all contents once and preserves slider settings');

    await page.getByRole('button', { name: /fit view/i }).click();
    await head('transpose').click();
    await page.locator('.graph-canvas').press('Control+g');
    await page.waitForFunction(() => window.__editor.getState().document.nodes.find((n) => n.id === 'transpose').parent !== 'root');
    const midiDoc = await doc();
    const midiGroup = midiDoc.nodes.find((n) => n.id === 'transpose').parent;
    assert.equal(midiDoc.nodes.filter((n) => n.parent === midiGroup && n.data.kind === 'midi').length, 2);
    await assertHealthy();
    checks.push('Ctrl+G creates MIDI group inputs/outputs accepted by the engine');

    // Nested groups also retain their hierarchy through a real engine paste.
    await page.locator('.graph-canvas').press('Control+g');
    await page.waitForFunction((id) => window.__editor.getState().document.nodes.find((n) => n.id === id).parent !== 'root', midiGroup);
    const nested = await doc();
    const outer = nested.nodes.find((n) => n.id === midiGroup).parent;
    await page.locator('.graph-canvas').press('Control+c');
    await page.locator('.graph-canvas').press('Control+v');
    await page.waitForFunction((id) => window.__editor.getState().selectedIds[0] !== id, outer);
    const nestedPaste = await doc();
    const outerCopy = await page.evaluate(() => window.__editor.getState().selectedIds[0]);
    const innerCopy = nestedPaste.nodes.find((n) => n.parent === outerCopy && n.type === 'group');
    assert.ok(innerCopy);
    assert.equal(nestedPaste.nodes.filter((n) => n.parent === innerCopy.id).length, 3);
    await page.locator('.graph-canvas').press('Delete');
    await page.waitForFunction((id) => !window.__editor.getState().document.nodes.some((n) => n.id === id), outerCopy);
    await assertHealthy();
    checks.push('nested groups copy/paste and delete with hierarchy intact');

    // Context-menu paste uses the clicked canvas location; wire removal is an
    // engine transaction, not just a local React Flow removal.
    await page.getByRole('button', { name: /fit view/i }).click();
    await head('mod').click();
    await page.locator('.graph-canvas').press('Control+c');
    const beforePasteHere = (await doc()).nodes.length;
    await page.locator('.react-flow__pane').click({ button: 'right', position: { x: 30, y: 100 } });
    await page.getByRole('menuitem', { name: /Paste here/ }).click();
    await page.waitForFunction((count) => window.__editor.getState().document.nodes.length === count + 1, beforePasteHere);
    const here = await page.evaluate(() => window.__editor.getState().selectedIds[0]);
    const herePosition = (await doc()).nodes.find((n) => n.id === here).metadata[key].position;
    assert.notDeepEqual(herePosition, (await doc()).nodes.find((n) => n.id === 'mod').metadata[key].position);
    await page.evaluate(async (id) => window.__editor.getState().connectPorts(id, 'out', 'out', 'in'), here);
    const withWire = await doc();
    const wire = withWire.connections.find((e) => e.from === here);
    const wirePath = page.locator(`.react-flow__edge[data-id="${wire.id}"] .react-flow__edge-interaction`);
    await wirePath.dispatchEvent('contextmenu', { clientX: 400, clientY: 200 });
    await page.getByRole('menuitem', { name: 'Disconnect wire' }).click();
    await page.waitForFunction((id) => !window.__editor.getState().document.connections.some((e) => e.id === id), wire.id);
    await page.locator('.graph-canvas').press('Delete');
    await page.waitForFunction((id) => !window.__editor.getState().document.nodes.some((n) => n.id === id), here);
    await assertHealthy();
    checks.push('context-menu paste at cursor and disconnect wire');

    // Save/load round-trip, including positions and ranges.
    const saved = await page.evaluate(() => window.__editor.getState().saveDocument());
    await page.evaluate((json) => window.__editor.getState().loadDocument(json), saved);
    assert.deepEqual((await doc()).nodes.find((n) => n.id === 'gain').metadata[key].sliders.gain, { min: -2, max: 3, step: 0.25 });
    await page.evaluate(() => window.__editor.getState().play());
    await assertHealthy();
    assert.deepEqual(errors, []);
    checks.push('save/load round-trip and playback after structural edits');
    await page.getByRole('button', { name: /fit view/i }).click();
    await fs.mkdir(path.join(webRoot, '../build'), { recursive: true });
    await page.screenshot({ path: path.join(webRoot, '../build/editor-regression.png') });
    console.log(JSON.stringify({ status: 'passed', checks }, null, 2));
  } catch (error) {
    if (page) {
      console.error('Editor state:', await page.evaluate(() => ({ error: window.__editor?.getState().lastError, selected: window.__editor?.getState().selectedIds, nodes: window.__editor?.getState().document?.nodes.length })).catch(() => null));
      await fs.mkdir(path.join(webRoot, '../build'), { recursive: true });
      await page.screenshot({ path: path.join(webRoot, '../build/editor-failure.png') }).catch(() => {});
    }
    console.error({ completed: checks, log });
    throw error;
  } finally { if (browser) await browser.close(); if (server) server.kill(); }
})().catch((error) => { console.error(error); process.exitCode = 1; });
