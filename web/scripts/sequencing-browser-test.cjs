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
  const checks = [], artifacts = path.resolve(webRoot, '../build/sequencing-browser');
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
    await page.goto(url); await require('./activate-audio.cjs')(page);
    await page.waitForFunction(() => window.__editor?.getState().connected);
    await page.evaluate(async fixture => { const s = window.__editor.getState(); await s.setAudible(false); await s.loadDocument(JSON.stringify(fixture)); }, fixture);
    const healthy = async () => assert.equal(await page.evaluate(() => window.__editor.getState().lastError), null);
    const bank = id => page.evaluate(id => window.__editor.getState().document.nodes.find(n => n.id === id).data, id);
    await healthy();
    await page.getByRole('button', { name: 'Live', exact: true }).click();
    assert.ok((await page.locator('.live-slot-line').first().boundingBox()).height <= 30);
    await page.getByRole('button', { name: 'Select Bass A on Bass', exact: true }).dblclick();
    await page.getByRole('textbox', { name: 'Pattern name' }).fill('Bass main');
    await page.getByRole('button', { name: 'Apply changes', exact: true }).click();
    await page.waitForFunction(() => window.__editor.getState().document.nodes.find(n => n.id === 'seq').data.patterns[0].name === 'Bass main');
    await page.getByRole('button', { name: 'Close editor', exact: true }).click();
    checks.push('compact rows and double-click docked pattern editing');

    await page.locator('.live-slot-line').filter({ has: page.getByRole('button', { name: 'Select Bass B on Bass', exact: true }) }).dragTo(page.getByRole('button', { name: 'Create pattern in Bass, scene 3', exact: true }));
    await page.waitForFunction(() => window.__editor.getState().document.nodes.find(n => n.id === 'seq').data.slots[2] === 'b');
    assert.equal((await bank('seq')).slots[1], null);
    await page.getByRole('button', { name: 'Undo', exact: true }).click();
    await page.waitForFunction(() => window.__editor.getState().document.nodes.find(n => n.id === 'seq').data.slots[1] === 'b');
    checks.push('native drag/drop moves slots and undo restores them');

    await page.getByRole('combobox', { name: 'Launch quantization' }).selectOption('0');
    await page.getByRole('button', { name: 'Record arrangement', exact: true }).click();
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
    await page.getByRole('button', { name: 'Record MIDI into Bass', exact: true }).click();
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
    assert.deepEqual(errors, []); await healthy();
    console.log(JSON.stringify({ checks, screenshots: artifacts }, null, 2));
  } catch (error) {
    if (page) { await page.screenshot({ path: path.join(artifacts, 'failure.png') }).catch(() => {}); console.error(await page.evaluate(() => ({ error: window.__editor?.getState().lastError, status: window.__editor?.getState().engineStatus })).catch(() => ({}))); }
    console.error(log); throw error;
  } finally { await browser?.close(); server?.kill(); }
})().catch(error => { console.error(error); process.exitCode = 1; });
