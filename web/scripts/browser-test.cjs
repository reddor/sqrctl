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
    assert.equal(await head('gain').count(), 0, 'Group contents are hidden on the parent canvas');
    await page.locator(`[data-id="${group.id}"] .group-title`).dblclick();
    await page.waitForFunction((id) => window.__editor.getState().currentGroup === id, group.id);
    await head('gain').click();
    await waitSelected(['gain']);
    await page.getByRole('navigation', { name: 'Graph hierarchy' }).getByRole('button', { name: 'Root', exact: true }).click();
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

    // The module's parent position is independent from its interior canvas.
    await page.getByRole('button', { name: /fit view/i }).click();
    const title = page.locator(`[data-id="${group.id}"] .group-title`);
    const titleBox = await title.boundingBox();
    const beforeMove = await doc();
    await page.mouse.move(titleBox.x + 20, titleBox.y + 8); await page.mouse.down();
    await page.mouse.move(titleBox.x + 90, titleBox.y + 58, { steps: 8 }); await page.mouse.up();
    await page.waitForFunction(({ id, x }) => window.__editor.getState().document.nodes.find((n) => n.id === id).metadata['org.example.editor'].position[0] !== x, { id: group.id, x: beforeMove.nodes.find((n) => n.id === group.id).metadata[key].position[0] });
    const moved = await doc();
    for (const old of beforeMove.nodes.filter((n) => n.parent === group.id)) {
      const now = moved.nodes.find((n) => n.id === old.id);
      assert.deepEqual(now.metadata[key].position, old.metadata[key].position);
    }
    assert.deepEqual(moved.nodes.find((n) => n.id === 'gain').metadata[key].sliders.gain, { min: -2, max: 3, step: 0.25 });
    checks.push('double-click opens groups; moving a module preserves its interior layout and slider settings');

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

    // A realistic instrument with another group inside it exercises the full
    // Root > Instrument > Group hierarchy and dynamic signal/MIDI handles.
    await page.evaluate((data) => window.__editor.getState().loadDocument(JSON.stringify(data)), { operations: [
      { op: 'node.create', id: 'synth-nav', type: 'instrument', name: 'Synth', data: { voices: 4 }, metadata: position(100, 800) },
      { op: 'node.create', id: 'tone-nav', type: 'group', name: 'Tone', parent: 'synth-nav', metadata: position(0, 0) },
      { op: 'node.create', id: 'voice-nav', type: 'oscillator', parent: 'tone-nav', metadata: position(0, 0) },
      { op: 'node.create', id: 'tone-out-nav', type: 'group.output', parent: 'tone-nav', data: { port: 'audio' }, metadata: position(380, 0) },
      { op: 'node.create', id: 'synth-out-nav', type: 'group.output', parent: 'synth-nav', data: { port: 'audio' }, metadata: position(380, 0) },
      { op: 'connect', from: 'voice-nav', output: 'out', to: 'tone-out-nav', input: 'in' },
      { op: 'connect', from: 'tone-nav', output: 'audio', to: 'synth-out-nav', input: 'in' },
      { op: 'connect', from: 'seq', output: 'out', to: 'synth-nav', input: 'midi' },
      { op: 'connect', from: 'synth-nav', output: 'audio', to: 'out', input: 'in' },
    ] });
    const hierarchy = page.getByRole('navigation', { name: 'Graph hierarchy' });
    const viewport = async () => {
      // React Flow applies fit/restore after its node measurement and update queues.
      await page.evaluate(() => new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(() => requestAnimationFrame(resolve)))));
      return page.locator('.react-flow__viewport').evaluate((el) => getComputedStyle(el).transform);
    };
    const visibleIds = () => page.locator('.react-flow__node').evaluateAll((els) => els.map((el) => el.dataset.id).sort());
    await page.getByRole('button', { name: /fit view/i }).click();
    const rootViewport = await viewport();
    const navigationRevision = (await doc()).revision;
    await head('synth-nav').dblclick();
    await page.waitForFunction(() => window.__editor.getState().currentGroup === 'synth-nav');
    assert.deepEqual(await visibleIds(), ['synth-out-nav', 'tone-nav']);
    assert.match(await hierarchy.innerText(), /Root[\s\S]*Synth/);
    const instrumentViewportBeforeZoom = await viewport();
    await page.getByRole('button', { name: /zoom in/i }).click();
    await page.waitForFunction((before) => getComputedStyle(document.querySelector('.react-flow__viewport')).transform !== before, instrumentViewportBeforeZoom);
    const instrumentViewport = await viewport();
    await page.locator('[data-id="tone-nav"]').getByRole('button', { name: 'Open group' }).click();
    await page.waitForFunction(() => window.__editor.getState().currentGroup === 'tone-nav');
    assert.deepEqual(await visibleIds(), ['tone-out-nav', 'voice-nav']);
    assert.match(await hierarchy.innerText(), /Root[\s\S]*Synth[\s\S]*Tone/);
    assert.equal((await doc()).revision, navigationRevision, 'Navigation must not edit the engine document');
    await page.locator('.graph-canvas').press('Alt+ArrowUp');
    await page.waitForFunction(() => window.__editor.getState().currentGroup === 'synth-nav');
    assert.equal(await viewport(), instrumentViewport, 'Returning restores this level\'s zoom and pan');
    await hierarchy.getByRole('button', { name: 'Root', exact: true }).click();
    await page.waitForFunction(() => window.__editor.getState().currentGroup === 'root');
    assert.equal(await viewport(), rootViewport);
    assert.equal(await head('voice-nav').count(), 0);
    checks.push('instrument/group navigation, breadcrumbs, Alt+Up and independent viewport restoration');

    const controls = page.locator('.react-flow__controls-button');
    for (let i = 0; i < await controls.count(); i++) {
      const colors = await controls.nth(i).evaluate((el) => {
        const style = getComputedStyle(el);
        return { bg: style.backgroundColor, fg: style.color, fill: getComputedStyle(el.querySelector('svg')).fill };
      });
      assert.equal(colors.bg, 'rgb(35, 38, 48)');
      assert.equal(colors.fg, 'rgb(230, 232, 238)');
      assert.equal(colors.fill, colors.fg);
    }
    await controls.first().hover();
    await page.waitForFunction(() => getComputedStyle(document.querySelector('.react-flow__controls-button:hover')).backgroundColor === 'rgb(44, 48, 60)');
    assert.equal(await controls.first().evaluate((el) => getComputedStyle(el).backgroundColor), 'rgb(44, 48, 60)');
    checks.push('dark zoom and fit controls, including hover and icon colors');

    await head('synth-nav').click();
    await page.locator('.graph-canvas').press('Enter');
    await page.waitForFunction(() => window.__editor.getState().currentGroup === 'synth-nav');
    await head('tone-nav').dblclick();
    await page.waitForFunction(() => window.__editor.getState().currentGroup === 'tone-nav');
    await page.getByTitle(/^constant —/).click();
    await page.waitForFunction(() => window.__editor.getState().document.nodes.some((n) => n.type === 'constant' && n.parent === 'tone-nav'));
    const newConstant = (await doc()).nodes.find((n) => n.type === 'constant' && n.parent === 'tone-nav');
    await page.locator('.graph-canvas').press('Control+c');
    await hierarchy.getByRole('button', { name: 'Synth', exact: true }).click();
    await page.locator('.graph-canvas').press('Control+v');
    await page.waitForFunction(() => window.__editor.getState().document.nodes.some((n) => n.type === 'constant' && n.parent === 'synth-nav'));
    await head('tone-nav').dblclick();
    await page.getByTitle(/^group.input —/).click();
    await page.waitForFunction(() => window.__editor.getState().document.nodes.some((n) => n.type === 'group.input' && n.parent === 'tone-nav'));
    const dataTransfer = await page.evaluateHandle(() => new DataTransfer());
    await dataTransfer.evaluate((data) => data.setData('application/sqrctl-node', 'gain'));
    await page.locator('.graph-canvas').dispatchEvent('drop', { dataTransfer, clientX: 500, clientY: 400 });
    await dataTransfer.dispose();
    await page.waitForFunction(() => window.__editor.getState().document.nodes.some((n) => n.type === 'gain' && n.parent === 'tone-nav'));
    await page.locator('.graph-canvas').press('Control+a');
    const scopedIds = await page.evaluate(() => window.__editor.getState().selectedIds);
    assert.ok(scopedIds.includes(newConstant.id));
    assert.ok(scopedIds.every((id) => (scopedIds.length > 0 && !['synth-nav', 'tone-nav', 'out'].includes(id))));
    assert.equal(scopedIds.length, (await doc()).nodes.filter((n) => n.parent === 'tone-nav').length);
    await assertHealthy();
    checks.push('palette, drag/drop, generated group ports, cross-level paste and Select all target the open group');

    await page.evaluate(() => window.__editor.getState().createNode('group', [0, 500]));
    const emptyGroup = await page.evaluate(() => window.__editor.getState().selectedIds[0]);
    await page.getByRole('button', { name: /fit view/i }).click();
    await page.locator(`[data-id="${emptyGroup}"]`).getByRole('button', { name: 'Open group' }).click();
    await page.waitForFunction((id) => window.__editor.getState().currentGroup === id, emptyGroup);
    assert.match(await page.locator('.canvas-empty').innerText(), /This group is empty/);
    await page.getByTitle(/^constant —/).click();
    await page.waitForSelector('.react-flow__node');
    await viewport();
    const firstNode = await page.locator('.react-flow__node').boundingBox();
    const emptyCanvas = await page.locator('.react-flow').boundingBox();
    assert.ok(firstNode.x >= emptyCanvas.x && firstNode.x + firstNode.width <= emptyCanvas.x + emptyCanvas.width);
    await page.evaluate(async () => {
      const s = window.__editor.getState();
      await Promise.all([s.createNode('group.input', [400, 0]), s.createNode('group.input', [400, 100])]);
    });
    const newPorts = (await doc()).nodes.filter((n) => n.parent === emptyGroup && n.type === 'group.input');
    assert.deepEqual(newPorts.map((n) => n.data.port).sort(), ['input-1', 'input-2']);
    await page.evaluate((id) => window.__editor.getState().deleteNode(id), emptyGroup);
    await page.waitForFunction(() => window.__editor.getState().currentGroup === 'tone-nav');
    await assertHealthy();
    checks.push('empty groups frame their first node and rapid port creation gets unique IDs');

    await page.getByRole('button', { name: /fit view/i }).click();
    await page.locator('.graph-canvas').press('Escape');
    await fs.mkdir(path.join(webRoot, '../build'), { recursive: true });
    await page.screenshot({ path: path.join(webRoot, '../build/editor-hierarchy.png') });
    // Deleting an open group (e.g. by another client) must not strand the UI.
    await page.evaluate(() => window.__editor.getState().deleteNode('tone-nav'));
    await page.waitForFunction(() => window.__editor.getState().currentGroup === 'synth-nav');
    assert.ok(await head('synth-out-nav').count());
    await page.evaluate(() => window.__editor.getState().deleteNode('synth-nav'));
    await page.waitForFunction(() => window.__editor.getState().currentGroup === 'root');
    checks.push('deleting the current level returns to its surviving parent');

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
