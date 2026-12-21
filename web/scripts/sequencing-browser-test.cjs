// End-to-end sequencing against the real WASM control engine and AudioWorklet.
const { spawn } = require('node:child_process');
const http = require('node:http');
const path = require('node:path');
const fs = require('node:fs/promises');
const assert = require('node:assert/strict');
const { chromium } = require('playwright');
const webRoot = path.resolve(__dirname, '..');
const url = process.env.SQRCTL_TEST_URL || 'http://127.0.0.1:5214';
const notes = (id, pitch) => ({ id, name: id === 'a' ? 'Bass A' : 'Bass B', length: 1, loop: true, notes: [{ beat: 0, duration: .5, note: pitch, velocity: 92, channel: 0 }] });
const fixture = { operations: [
  { op: 'node.create', id: 'keys', type: 'midi.input', name: 'Keys' },
  { op: 'node.create', id: 'seq', type: 'sequencer', name: 'Bass', data: { patterns: [notes('a', 48), notes('b', 55)], slots: ['a', 'b'], clips: [] } },
  { op: 'node.create', id: 'motion', type: 'automation', name: 'Filter', data: { patterns: [{ id: 'rise', name: 'Rise', length: 1, loop: true, points: [{ beat: 0, values: [0] }, { beat: 1, values: [.1] }] }], slots: ['rise'], clips: [], idle: [0] } },
  { op: 'node.create', id: 'out', type: 'midi.output' },
  { op: 'node.create', id: 'audio', type: 'audio.output' },
  { op: 'connect', from: 'keys', output: 'out', to: 'seq', input: 'in' },
  { op: 'connect', from: 'seq', output: 'out', to: 'out', input: 'in' },
  { op: 'connect', from: 'motion', output: 'out', to: 'audio', input: 'in' },
] };
(async () => {
  let server, browser, page, log = '';
  const checks = [], artifacts = path.resolve(webRoot, process.env.SQRCTL_TEST_ARTIFACTS || '../build/sequencing-browser');
  try {
    await fs.mkdir(artifacts, { recursive: true });
    if (!process.env.SQRCTL_TEST_URL) {
      server = spawn(process.execPath, [path.join(webRoot, 'node_modules/vite/bin/vite.js'), '--port', '5214', '--strictPort'], { cwd: webRoot, windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'] });
      server.stdout.on('data', data => { log += data; }); server.stderr.on('data', data => { log += data; });
    }
    for (let i = 0; i < 60; i++) {
      if (await new Promise(resolve => http.get(url, res => { res.resume(); resolve(res.statusCode === 200); }).on('error', () => resolve(false)))) break;
      await new Promise(resolve => setTimeout(resolve, 250));
    }
    browser = await chromium.launch({ headless: true, executablePath: process.env.SQRCTL_BROWSER || undefined, args: ['--autoplay-policy=no-user-gesture-required'] });
    page = await browser.newPage({ viewport: { width: 1600, height: 1000 } });
    const errors = []; page.on('pageerror', error => errors.push(error.message));
    await require('./master-midi-checks.cjs').install(page);
    await require('./seed-local-patch.cjs')(page);
    await page.goto(url); await require('./activate-audio.cjs')(page);
    await page.waitForFunction(() => window.__editor?.getState().connected);
    await page.evaluate(async fixture => { const s = window.__editor.getState(); await s.setAudible(false); await s.loadDocument(JSON.stringify(fixture)); }, fixture);
    const healthy = async () => assert.equal(await page.evaluate(() => window.__editor.getState().lastError), null);
    const bank = id => page.evaluate(id => window.__editor.getState().document.nodes.find(n => n.id === id).data, id);
    await healthy();
    await require('./bar-sync-checks.cjs')(page);
    checks.push('Live launch, editor preview, MIDI recording and replay after a mid-bar finish all start on bar boundaries');
    checks.push('Arrange MIDI lane recording, cancel, transport arm, clip placement and one-step undo');
    if (process.env.SQRCTL_BAR_ONLY) {
      assert.deepEqual(errors, []); await healthy();
      console.log(JSON.stringify({ checks }, null, 2));
      return;
    }
    await require('./pattern-navigation-checks.cjs')(page);
    checks.push('workspace navigation applies drafts, closes unchanged drafts, and retains disconnected or conflicting drafts');
    await page.evaluate(() => window.__editor.getState().select(null));
    const transport = page.getByRole('group', { name: 'Transport', exact: true });
    assert.equal(await transport.getByRole('button', { name: 'Record arrangement', exact: true }).count(), 1);
    assert.ok((await page.getByRole('button', { name: 'Mixer', exact: true }).boundingBox()).x < (await transport.boundingBox()).x);
    await page.getByRole('button', { name: 'Live', exact: true }).click();
    assert.ok((await page.locator('.live-slot-line').first().boundingBox()).height >= 40);
    await page.getByRole('button', { name: 'Select Bass A on Bass', exact: true }).dblclick();
    assert.equal(await page.getByRole('main', { name: 'Live sequencer' }).isVisible(), false);
    const editor = page.getByRole('region', { name: 'Sequencer editor', exact: true });
    assert.ok((await editor.boundingBox()).height > 550);
    const nameField = editor.getByLabel('Pattern name', { exact: true });
    await editor.getByLabel('Pattern settings', { exact: true }).click();
    await nameField.fill('Unsaved');
    await nameField.press('Control+z'); assert.equal(await nameField.inputValue(), 'Bass A');
    await nameField.press('Control+Shift+z'); assert.equal(await nameField.inputValue(), 'Unsaved');
    await editor.getByRole('button', { name: 'Undo edit', exact: true }).click();
    assert.equal(await nameField.inputValue(), 'Bass A');
    const velocity = editor.getByLabel('Velocity', { exact: true });
    await editor.getByLabel('Note properties', { exact: true }).click();
    await velocity.fill('80'); await velocity.press('Control+z');
    await page.waitForFunction(() => document.querySelector('input[aria-label="Velocity"]')?.value === '92');
    assert.equal(await velocity.inputValue(), '92');
    await editor.getByLabel('Pattern settings', { exact: true }).click();
    await nameField.fill('Bass main');
    await page.screenshot({ path: path.join(artifacts, 'pattern-editor.png') });
    await page.waitForFunction(() => document.querySelector('[aria-label="Pattern sync status"]')?.textContent.includes('all changes synced'));
    await page.waitForFunction(() => window.__editor.getState().document.nodes.find(n => n.id === 'seq').data.patterns[0].name === 'Bass main');
    await page.getByRole('button', { name: 'Close editor', exact: true }).click();
    checks.push('left navigation, transport recording, accessible Live rows, focused editor and draft undo/redo');

    await page.locator('.live-slot-line').filter({ has: page.getByRole('button', { name: 'Select Bass B on Bass', exact: true }) }).dragTo(page.getByRole('button', { name: 'Create pattern in Bass, scene 3', exact: true }));
    await page.waitForFunction(() => window.__editor.getState().document.nodes.find(n => n.id === 'seq').data.slots[2] === 'b');
    assert.equal((await bank('seq')).slots[1], null);
    await page.getByRole('button', { name: 'Undo', exact: true }).click();
    await page.waitForFunction(() => window.__editor.getState().document.nodes.find(n => n.id === 'seq').data.slots[1] === 'b');
    checks.push('native drag/drop moves slots and undo restores them');

    await page.getByRole('combobox', { name: 'Launch quantization' }).selectOption('0');
    await page.getByRole('button', { name: 'Record arrangement', exact: true }).click();
    assert.equal(await page.evaluate(() => window.__editor.getState().playing), false);
    await page.getByRole('button', { name: 'Launch scene 1', exact: true }).click();
    await page.waitForFunction(() => { const lanes = window.__editor.getState().engineStatus?.sequencing?.lanes; return lanes?.seq?.mode === 1 && lanes?.motion?.mode === 1; });
    const starts = await page.evaluate(() => { const lanes = window.__editor.getState().engineStatus.sequencing.lanes; return [lanes.seq.start, lanes.motion.start]; });
    assert.equal(starts[0], starts[1]);
    await page.waitForTimeout(180);
    await page.getByRole('button', { name: 'Launch Bass B on Bass', exact: true }).click();
    await page.waitForFunction(() => window.__editor.getState().engineStatus?.sequencing?.lanes?.seq?.patternId === 'b');
    await page.waitForTimeout(180);
    await page.getByRole('button', { name: 'Finish recording', exact: true }).click();
    await page.waitForFunction(() => window.__editor.getState().committedTake && !window.__editor.getState().sequenceBusy);
    await healthy();
    assert.equal((await bank('seq')).clips.length, 2); assert.equal((await bank('motion')).clips.length, 1);
    checks.push('atomic note/automation scenes and arrangement recording through the AudioWorklet');
    await page.screenshot({ path: path.join(artifacts, 'live.png') });
    await page.getByRole('button', { name: 'Arrange', exact: true }).click();
    assert.equal(await page.locator('.arrangement-clip').count(), 3);
    await page.locator('.arrangement-clip').first().click();
    await page.getByRole('button', { name: 'Make unique', exact: true }).click(); await healthy();
    await page.screenshot({ path: path.join(artifacts, 'arrange.png') });
    await page.getByRole('button', { name: 'Undo', exact: true }).click();
    await page.getByRole('button', { name: 'Undo', exact: true }).click();
    await page.waitForFunction(() => window.__editor.getState().document.nodes.find(n => n.id === 'seq').data.clips.length === 0);
    assert.equal((await bank('motion')).clips.length, 0);
    await page.getByRole('button', { name: 'Redo', exact: true }).click();
    await page.waitForFunction(() => window.__editor.getState().document.nodes.find(n => n.id === 'seq').data.clips.length === 2);
    checks.push('arrangement editing and the whole multi-lane take as one undo/redo action');

    await page.getByRole('button', { name: 'Stop', exact: true }).click();
    await page.getByRole('button', { name: 'Return to start', exact: true }).click();
    await page.getByRole('button', { name: 'Live', exact: true }).click();
    const before = (await bank('seq')).patterns.length;
    await page.getByRole('button', { name: 'Record MIDI in Bass, scene 3', exact: true }).click();
    await page.waitForFunction(() => window.__editor.getState().engineStatus?.sequencing?.take?.state === 'recording');
    await page.evaluate(() => window.__editor.getState().sendNote('keys', 65, true));
    await page.waitForTimeout(150);
    await page.evaluate(() => window.__editor.getState().sendNote('keys', 65, false));
    await page.getByRole('button', { name: 'Finish recording', exact: true }).click();
    await page.waitForFunction(before => window.__editor.getState().document.nodes.find(n => n.id === 'seq').data.patterns.length === before + 1, before);
    await healthy();
    const recorded = (await bank('seq')).patterns.at(-1);
    assert.equal(recorded.notes.length, 1); assert.equal(recorded.notes[0].note, 65); assert.ok(recorded.notes[0].duration > .1);
    const saved = await page.evaluate(() => window.__editor.getState().saveDocument());
    await page.evaluate(saved => window.__editor.getState().loadDocument(saved), saved);
    assert.deepEqual((await bank('seq')).patterns.at(-1), recorded);
    checks.push('live MIDI input recording, new pattern insertion and project save/load');
    // Deterministic clips exercise native HTML dragging and pointer trimming.
    await page.evaluate(async () => {
      const s = window.__editor.getState();
      await s.stop();
      const seq = s.document.nodes.find(n => n.id === 'seq');
      const lead = { id: 'lead', name: 'Lead', length: 4, loop: true, notes: [{ beat: 0, duration: 1, note: 60, velocity: 90, channel: 0 }, { beat: 2, duration: .5, note: 67, velocity: 100, channel: 0 }] };
      await s.sequenceEdit([
        { op: 'node.data', id: 'seq', data: { ...seq.data, patterns: [lead], slots: ['lead'], clips: [{ id: 'test-clip', pattern: 'lead', beat: 4, length: 8, offset: 1, loop: true }] } },
        { op: 'node.create', id: 'second', type: 'sequencer', name: 'Second', data: { patterns: [{ ...lead, id: 'empty', name: 'Empty', notes: [] }], slots: ['empty'], clips: [] } },
      ], 'Drag fixture');
    });
    await page.getByRole('button', { name: 'Arrange', exact: true }).click();
    const track = id => page.locator('.arrangement-track[data-lane="' + id + '"]');
    const clip = id => track(id).locator('.arrangement-clip');
    // Grab 2 beats inside the clip; drop at beat 10 -> start beat 8.
    await clip('seq').dragTo(track('second'), { sourcePosition: { x: 48, y: 15 }, targetPosition: { x: 240, y: 22 } });
    await page.waitForFunction(() => window.__editor.getState().document.nodes.find(n => n.id === 'second').data.clips[0]?.beat === 8);
    assert.equal((await bank('seq')).clips.length, 0);
    for (let i = 0; i < 3; i++) {
      await clip('second').dragTo(track('seq'), { sourcePosition: { x: 48, y: 15 }, targetPosition: { x: 144, y: 22 } });
      await page.waitForFunction(() => window.__editor.getState().document.nodes.find(n => n.id === 'seq').data.clips[0]?.beat === 4);
      await clip('seq').dragTo(track('second'), { sourcePosition: { x: 48, y: 15 }, targetPosition: { x: 240, y: 22 } });
      await page.waitForFunction(() => window.__editor.getState().document.nodes.find(n => n.id === 'second').data.clips[0]?.beat === 8);
    }
    assert.equal((await bank('seq')).patterns.length, 1); assert.equal((await bank('second')).patterns.length, 2);
    assert.equal((await bank('second')).clips.length, 1);
    checks.push('cross-lane round trips reuse patterns, preserve grab offset and select the moved clip');

    let handle = await clip('second').locator('.clip-trim-end').boundingBox();
    await page.mouse.move(handle.x + handle.width / 2, handle.y + handle.height / 2); await page.mouse.down();
    await page.mouse.move(handle.x + handle.width / 2 + 48, handle.y + handle.height / 2, { steps: 8 }); await page.mouse.up();
    await page.waitForFunction(() => window.__editor.getState().document.nodes.find(n => n.id === 'second').data.clips[0].length === 10);
    handle = await clip('second').locator('.clip-trim-start').boundingBox();
    await page.mouse.move(handle.x + handle.width / 2, handle.y + handle.height / 2); await page.mouse.down();
    await page.mouse.move(handle.x + handle.width / 2 + 24, handle.y + handle.height / 2, { steps: 8 }); await page.mouse.up();
    await page.waitForFunction(() => window.__editor.getState().document.nodes.find(n => n.id === 'second').data.clips[0].beat === 9);
    assert.equal((await bank('second')).clips[0].offset, 2);
    const offset = page.getByRole('spinbutton', { name: 'Offset', exact: true });
    await offset.fill('100'); await offset.press('Enter');
    assert.equal(await offset.inputValue(), '2'); assert.equal((await bank('second')).clips[0].offset, 2);
    // A valid next edit clears the reported validation error.
    await clip('second').press('ArrowLeft');
    await page.waitForFunction(() => window.__editor.getState().document.nodes.find(n => n.id === 'second').data.clips[0].beat === 8);
    await clip('second').press('Control+d');
    await page.waitForFunction(() => window.__editor.getState().document.nodes.find(n => n.id === 'second').data.clips.length === 2);
    await clip('second').first().press('Delete');
    await page.waitForFunction(() => window.__editor.getState().document.nodes.find(n => n.id === 'second').data.clips.length === 1);
    await page.getByRole('button', { name: 'Undo', exact: true }).click();
    await page.waitForFunction(() => window.__editor.getState().document.nodes.find(n => n.id === 'second').data.clips.length === 2);
    checks.push('pointer edge trimming preserves phase; keyboard nudge, duplicate, delete and undo');
    await page.screenshot({ path: path.join(artifacts, 'arrange-polished.png') });

    await clip('second').first().dblclick();
    assert.equal(await page.getByRole('main', { name: 'Arrangement sequencer' }).isVisible(), false);
    // A multi-event pointer gesture must undo as one draft edit.
    const piano = page.getByRole('application', { name: 'Piano roll editor' });
    const noteBefore = await editor.getByLabel('Note beat', { exact: true }).inputValue();
    const noteBox = await piano.locator('.piano-note').first().boundingBox();
    await page.mouse.move(noteBox.x + 10, noteBox.y + noteBox.height / 2); await page.mouse.down();
    await page.mouse.move(noteBox.x + 120, noteBox.y + noteBox.height / 2, { steps: 10 }); await page.mouse.up();
    assert.notEqual(await editor.getByLabel('Note beat', { exact: true }).inputValue(), noteBefore);
    await piano.press('Control+z');
    await page.waitForFunction(expected => document.querySelector('input[aria-label="Note beat"]')?.value === expected, noteBefore);
    assert.equal(await editor.getByLabel('Note beat', { exact: true }).inputValue(), noteBefore);
    await editor.getByLabel('Pattern settings', { exact: true }).click();
    await nameField.fill('Lead edited');
    await editor.getByRole('button', { name: 'Close editor', exact: true }).click();
    await page.waitForFunction(() => window.__editor.getState().patternNode === null);
    const secondBank = await bank('second'); assert.equal(secondBank.patterns.find(p => p.id === secondBank.clips[0].pattern)?.name, 'Lead edited');
    assert.equal(await clip('second').count(), 2);
    checks.push('Arrange is hidden during editing; pointer draft undo and apply-and-return preserve selection');

    await page.setViewportSize({ width: 900, height: 700 });
    await clip('second').first().dblclick();
    assert.ok((await piano.boundingBox()).height >= 350);
    await page.screenshot({ path: path.join(artifacts, 'pattern-editor-small.png') });
    assert.ok((await editor.getByRole('button', { name: 'Close editor', exact: true }).boundingBox()).y < 700);
    await editor.getByRole('button', { name: 'Close editor', exact: true }).click();
    await page.setViewportSize({ width: 1600, height: 1000 });
    await require('./master-midi-checks.cjs')(page);
    checks.push('master keyboard selection and piano focus, transformed input recording, safe destination changes, pattern overdub, armed transport, exact Live slot, unplug cleanup and undo');
    await page.screenshot({ path: path.join(artifacts, 'master-midi.png') });
    await require('./live-overhaul-checks.cjs')(page, artifacts);
    checks.push('full-area Live grid, growing scenes, final-pattern deletion, all-channel stop, compatible preset replacement and undo/redo');
    await require('./arrangement-workspace-checks.cjs')(page, artifacts);
    checks.push('multi-clip selection, marquee, group move/copy/delete and undo, lane scrolling, Ctrl-wheel zoom, Shift-wheel pan, full-track fit, inline automation and separate Live editor');
    assert.deepEqual(errors, []); await healthy();
    console.log(JSON.stringify({ checks, screenshots: artifacts }, null, 2));
  } catch (error) {
    if (page) { await page.screenshot({ path: path.join(artifacts, 'failure.png') }).catch(() => {}); console.error(await page.evaluate(() => ({ error: window.__editor?.getState().lastError, status: window.__editor?.getState().engineStatus })).catch(() => ({}))); }
    console.error(log); throw error;
  } finally { await browser?.close(); server?.kill(); }
})().catch(error => { console.error(error); process.exitCode = 1; });
