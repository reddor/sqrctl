const { spawn } = require('node:child_process');
const http = require('node:http');
const path = require('node:path');
const fs = require('node:fs/promises');
const assert = require('node:assert/strict');
const { chromium } = require('playwright');
const webRoot = path.resolve(__dirname, '..'), url = process.env.SQRCTL_PIANO_URL || 'http://127.0.0.1:5217';
const original = [
  { beat: 1, duration: .5, note: 60, velocity: 90, channel: 2 },
  { beat: 1.5, duration: .5, note: 64, velocity: 80, channel: 3 },
  { beat: 4, duration: 1, note: 67, velocity: 100, channel: 0 },
  { beat: 6, duration: .5, note: 72, velocity: 100, channel: 0 },
];
(async () => {
  let browser, page, log = '';
  const artifacts = path.join(webRoot, '../build/piano-roll');
  const server = process.env.SQRCTL_PIANO_URL ? null : spawn(process.execPath, [path.join(webRoot, 'node_modules/vite/bin/vite.js'), '--port', '5217', '--strictPort'], { cwd: webRoot, windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'] });
  server?.stdout.on('data', c => log += c); server?.stderr.on('data', c => log += c);
  const checks = [];
  try {
    await fs.mkdir(artifacts, { recursive: true });
    for (let i = 0; i < 100; i++) {
      if (await new Promise(resolve => http.get(url, r => { r.resume(); resolve(r.statusCode === 200); }).on('error', () => resolve(false)))) break;
      await new Promise(resolve => setTimeout(resolve, 200));
    }
    browser = await chromium.launch({ headless: true, executablePath: process.env.SQRCTL_BROWSER || undefined });
    page = await browser.newPage({ viewport: { width: 1600, height: 1050 } });
    const errors = []; page.on('pageerror', e => errors.push(e.message));
    await page.addInitScript(() => {
      window.__audioSuspends = 0; window.__sequenceTransfers = 0; window.__planTransfers = 0;
      const suspend = AudioContext.prototype.suspend;
      AudioContext.prototype.suspend = function () { window.__audioSuspends++; return suspend.call(this); };
      const Worker = window.Worker;
      window.Worker = class extends Worker {
        constructor(...args) {
          super(...args);
          this.addEventListener('message', ({ data }) => {
            if (data.type === 'plan') window.__planTransfers++;
            if (data.type === 'sequences') window.__sequenceTransfers++;
          });
        }
      };
    });
    await require('./seed-local-patch.cjs')(page);
    await page.goto(url); await require('./activate-audio.cjs')(page);
    await page.waitForFunction(() => window.__editor?.getState().connected);
    await page.evaluate(async notes => {
      const s = window.__editor.getState(); await s.setAudible(false);
      await s.loadDocument(JSON.stringify({ operations: [{ op: 'node.create', id: 'seq', type: 'sequencer', data: { length: 8, notes } }] }));
      s.openPattern('seq');
    }, original);
    const editor = page.getByRole('region', { name: 'Sequencer editor', exact: true });
    const piano = editor.getByRole('application', { name: 'Piano roll editor' });
    const note = i => piano.locator(`.piano-note[data-note="${i}"]`);
    const titles = () => piano.locator('.piano-note title').allTextContents();
    const selected = () => piano.locator('.piano-note.active').count();
    const expectCount = n => page.waitForFunction(n => document.querySelectorAll('.piano-note').length === n, n);
    const undo = async () => { await piano.press('Control+z'); await page.waitForTimeout(50); };
    const point = (beat, pitch) => piano.evaluate((svg, [beat, pitch]) => {
      const { width, height } = svg.viewBox.baseVal;
      const start = Number(svg.dataset.viewStart), span = Number(svg.dataset.viewSpan), high = Number(svg.dataset.high), count = high - Number(svg.dataset.low) + 1;
      const p = new DOMPoint(64 + (beat - start) / span * (width - 84), 24 + (high - pitch + .5) * (height - 172) / count).matrixTransform(svg.getScreenCTM());
      return { x: p.x, y: p.y };
    }, [beat, pitch]);
    const drag = async (from, to) => { await page.mouse.move(from.x, from.y); await page.mouse.down(); await page.mouse.move(to.x, to.y, { steps: 12 }); await page.mouse.up(); };
    const menu = async label => { const summary = editor.getByLabel(label, { exact: true }); if (!await summary.evaluate(el => el.parentElement.open)) await summary.click(); };
    const view = () => piano.evaluate(svg => ({ start: Number(svg.dataset.viewStart), span: Number(svg.dataset.viewSpan), low: Number(svg.dataset.low), cursor: Number(svg.dataset.cursor) }));
    await expectCount(4);
    assert.equal(await editor.getByRole('toolbar').count(), 1);
    assert.equal(await editor.locator('.pattern-heading, .pattern-footer, .pattern-selection').count(), 0);
    await menu('Note properties');
    assert.equal(await editor.getByLabel('Velocity', { exact: true }).isVisible(), true);
    await editor.getByLabel('Velocity', { exact: true }).press('Escape');
    assert.equal(await editor.getByLabel('Velocity', { exact: true }).isVisible(), false);
    assert.equal(await editor.isVisible(), true);
    checks.push('one compact toolbar; note properties open on demand and Escape closes the menu without closing the editor');
    const pitchRange = editor.getByLabel('Pitch range'), scrollBefore = await editor.locator('.pattern-content').evaluate(el => el.scrollTop);
    await piano.hover(); await page.mouse.wheel(0, 120);
    await page.waitForFunction(() => document.querySelector('[aria-label="Pitch range"]').textContent.startsWith('A2'));
    assert.equal(await editor.locator('.pattern-content').evaluate(el => el.scrollTop), scrollBefore);
    assert.match(await editor.getByLabel('Pattern sync status').textContent(), /all changes synced/);
    await page.mouse.wheel(0, 100000);
    await page.waitForFunction(() => document.querySelector('[aria-label="Pitch range"]').textContent.startsWith('C-1'));
    await page.mouse.wheel(0, -100000);
    await page.waitForFunction(() => document.querySelector('[aria-label="Pitch range"]').textContent.startsWith('G7'));
    await editor.getByRole('button', { name: 'Close editor', exact: true }).click();
    await page.evaluate(() => window.__editor.getState().openPattern('seq'));
    assert.match(await pitchRange.textContent(), /^C3/);
    checks.push('wheel scrolls the piano grid and labels through the full MIDI range without editing notes or scrolling the page');

    await note(0).click(); await note(1).click({ modifiers: ['Shift'] });
    assert.equal(await selected(), 2);
    await note(1).click({ modifiers: ['Shift'] }); assert.equal(await selected(), 1);
    await piano.press('Escape');
    await drag(await point(.75, 66), await point(2.25, 58));
    assert.equal(await selected(), 2);
    const before = await titles();
    await drag(await point(1.2, 60), await point(2.2, 62));
    assert.match((await titles())[0], /D4 · beat 2/);
    assert.match((await titles())[1], /F♯4 · beat 2.5/);
    await undo(); assert.deepEqual(await titles(), before);
    checks.push('Shift-click and selection boxes, group movement preserves intervals, one undo restores the whole drag');

    await page.mouse.move(...Object.values(await point(1.2, 60))); await page.mouse.down();
    const copyTo = await point(3.2, 60); await page.mouse.move(copyTo.x, copyTo.y, { steps: 10 });
    await page.keyboard.down('Control'); await expectCount(6);
    await page.keyboard.up('Control'); await expectCount(4);
    await page.keyboard.down('Control'); await expectCount(6);
    await page.mouse.up(); await page.keyboard.up('Control');
    const copied = await titles(); assert.deepEqual(copied.slice(0, 4), before);
    assert.match(copied[4], /beat 3/); assert.match(copied[5], /beat 3.5/);
    await page.screenshot({ path: path.join(artifacts, 'selection-copy.png') });
    await undo(); await expectCount(4); assert.deepEqual(await titles(), before);
    await piano.press('Control+Shift+z'); await expectCount(6);
    await undo(); await expectCount(4);
    checks.push('copy mode toggles during an active drag; originals survive and copying is one undo/redo step');

    await note(0).click(); await note(1).click({ modifiers: ['Shift'] });
    const resize = await piano.locator('[data-note="0"][data-resize]').boundingBox();
    const a = await point(0, 60), b = await point(.5, 60);
    await drag({ x: resize.x + 3, y: resize.y + resize.height / 2 }, { x: resize.x + 3 + b.x - a.x, y: resize.y + resize.height / 2 });
    assert.match((await titles())[0], /· 1 beats/); assert.match((await titles())[1], /· 1 beats/);
    await undo(); assert.deepEqual(await titles(), before);
    await piano.press('Shift+ArrowUp'); assert.match((await titles())[0], /C5/);
    await undo(); assert.deepEqual(await titles(), before);
    await piano.press('Control+c');
    const insertion = await point(5, 56); await page.mouse.click(insertion.x, insertion.y);
    await piano.press('Control+v'); await expectCount(6);
    assert.match((await titles())[4], /beat 5/); assert.match((await titles())[5], /beat 5.5/);
    await undo(); await expectCount(4);
    await note(0).click(); await note(1).click({ modifiers: ['Shift'] });
    await piano.press('Control+d'); await expectCount(6);
    assert.match((await titles())[4], /beat 2/); assert.match((await titles())[5], /beat 2.5/);
    await undo(); await expectCount(4);
    checks.push('multi-note resize, octave transpose, copy/paste at the insertion marker, and duplication');

    await note(0).click();
    const cancelFrom = await point(1.2, 60), cancelTo = await point(2.2, 63);
    await page.mouse.move(cancelFrom.x, cancelFrom.y); await page.mouse.down(); await page.mouse.move(cancelTo.x, cancelTo.y, { steps: 8 });
    await page.keyboard.press('Escape'); await page.mouse.up();
    assert.deepEqual(await titles(), before); assert.equal(await editor.isVisible(), true);
    await piano.press('Control+a'); assert.equal(await selected(), 4);
    await piano.press('Delete'); await expectCount(0); await undo(); await expectCount(4);
    const synced = () => page.waitForFunction(() => document.querySelector('[aria-label="Pattern sync status"]')?.textContent.includes('all changes synced'));
    const stored = () => page.evaluate(() => window.__editor.getState().document.nodes.find(n => n.id === 'seq').data);
    await note(0).click(); await note(1).click({ modifiers: ['Shift'] });
    const bar = await piano.locator('[data-velocity][data-note="0"]').boundingBox();
    await drag({ x: bar.x + bar.width / 2, y: bar.y + bar.height / 2 }, { x: bar.x + bar.width / 2, y: bar.y + bar.height / 2 - 12 });
    await synced();
    const dynamics = (await stored()).notes;
    assert.ok(dynamics[0].velocity > 90); assert.equal(dynamics[0].velocity - dynamics[1].velocity, 10);
    assert.equal(dynamics[2].velocity, 100);
    await undo(); await synced(); assert.deepEqual((await stored()).notes, original);
    checks.push('velocity lane edits selected dynamics live, preserves relative velocity and undoes in one step');
    await menu('Pattern settings');
    await editor.getByRole('button', { name: '½ length', exact: true }).click(); await synced();
    assert.equal((await stored()).length, 4); assert.deepEqual((await stored()).notes, original);
    assert.equal(await piano.locator('.piano-note.outside').count(), 2);
    await editor.getByRole('button', { name: 'Fit notes', exact: true }).click(); await synced(); assert.equal((await stored()).length, 6.5);
    await undo(); await undo(); await synced(); assert.equal((await stored()).length, 8);
    await menu('Pattern settings');
    await editor.getByRole('button', { name: 'Repeat 2×', exact: true }).click(); await synced();
    assert.equal((await stored()).length, 16); assert.equal((await stored()).notes.length, 8);
    await undo(); await synced();
    const end = await piano.locator('[data-length]').boundingBox();
    await drag({ x: end.x + end.width / 2, y: end.y + end.height / 2 }, { x: (await point(5, 60)).x, y: end.y + end.height / 2 });
    await synced(); assert.equal((await stored()).length, 5); assert.equal((await stored()).notes.length, 4);
    await undo(); await synced();
    checks.push('shortening, fitting, repeating and dragging the loop end preserve overflow notes and sync without Apply');
    await piano.press('Escape'); await note(0).click();
    await menu('Note properties');
    await editor.getByLabel('Note beat', { exact: true }).fill('1.13');
    await editor.getByLabel('Duration (beats)', { exact: true }).fill('0.3');
    await piano.press('Shift+q'); await synced();
    assert.equal((await stored()).notes[0].beat, 1.25); assert.equal((await stored()).notes[0].duration, .25);
    await undo(); await undo(); await undo(); await synced();
    assert.deepEqual((await stored()).notes, original);
    await editor.getByRole('button', { name: 'Play', exact: true }).click();
    await note(0).click(); await menu('Note properties'); await editor.getByLabel('Velocity', { exact: true }).fill('61'); await synced();
    assert.equal((await stored()).notes[0].velocity, 61);
    assert.equal(await page.evaluate(() => window.__editor.getState().playing), true);
    await editor.getByRole('button', { name: 'Stop', exact: true }).click(); await undo(); await synced();
    checks.push('quantization handles starts and durations; note edits reach the running engine without stopping transport');
    await piano.press('-'); await piano.press('Home');
    const overflow = await point(9.25, 62); await page.mouse.dblclick(overflow.x, overflow.y);
    await synced(); assert.equal((await stored()).length, 8); assert.equal((await stored()).notes.at(-1).beat, 9.25);
    assert.equal(await piano.locator('.piano-note.outside').count(), 1);
    await undo(); await synced(); await piano.press('+'); await piano.press('Home');
    checks.push('drawing beyond the pattern range saves the note while leaving loop length unchanged');
    await page.screenshot({ path: path.join(artifacts, 'velocity-live-editor.png') });
    await piano.press('+'); await piano.press('Home');
    await piano.hover(); await page.keyboard.down('Shift'); await page.mouse.wheel(0, 400); await page.keyboard.up('Shift');
    await page.waitForFunction(() => Number(document.querySelector('.piano-roll').dataset.viewStart) > 0);
    await page.keyboard.down('Control'); await page.mouse.wheel(0, -200); await page.keyboard.up('Control');
    await page.waitForFunction(() => Number(document.querySelector('.piano-roll').dataset.viewSpan) < 4);
    checks.push('Escape cancels a gesture, select-all/delete/undo, horizontal scrolling and anchored zoom');
    const beforeRuler = await view(), rulerBox = await piano.locator('[data-ruler]').boundingBox();
    const rulerAt = { x: rulerBox.x + rulerBox.width * .4, y: rulerBox.y + 10 };
    await page.mouse.click(rulerAt.x, rulerAt.y);
    assert.ok((await view()).cursor > beforeRuler.start);
    await page.mouse.wheel(0, 300);
    await page.waitForFunction(start => Number(document.querySelector('.piano-roll').dataset.viewStart) > start, beforeRuler.start);
    assert.equal((await view()).low, beforeRuler.low);
    const zoomBefore = await view();
    await page.keyboard.down('Control'); await page.mouse.wheel(0, -120); await page.keyboard.up('Control');
    await page.waitForFunction(span => Number(document.querySelector('.piano-roll').dataset.viewSpan) < span, zoomBefore.span);
    const zoomAfter = await view();
    assert.ok(Math.abs(zoomBefore.start + zoomBefore.span * .4 - (zoomAfter.start + zoomAfter.span * .4)) < .01);
    await piano.press('f');
    assert.equal((await view()).start, 0); assert.ok((await view()).span > 8);
    await synced(); assert.deepEqual((await stored()).notes, original);
    checks.push('ruler cursor and wheel navigation preserve notes; pointer-anchored zoom and Fit view restore context');
    await page.setViewportSize({ width: 900, height: 700 });
    await page.screenshot({ path: path.join(artifacts, 'piano-small.png') });
    assert.ok((await piano.boundingBox()).height >= 350);
    assert.ok((await editor.getByRole('button', { name: 'Close editor', exact: true }).boundingBox()).y < 700);
    const toolbar = await editor.getByRole('toolbar').boundingBox();
    assert.ok(toolbar.height < 60, `compact toolbar height: ${toolbar.height}`);
    await menu('Note properties');
    const panel = await editor.locator('.pattern-menu[open] .pattern-menu-panel').boundingBox();
    assert.ok(panel.x >= 0 && panel.x + panel.width <= 900 && panel.y + panel.height <= 700);
    await piano.click({ position: { x: 20, y: 50 } });
    assert.equal(await editor.locator('.pattern-menu[open]').count(), 0);
    await editor.getByRole('button', { name: 'Close editor', exact: true }).click();
    await page.evaluate(async notes => {
      const s = window.__editor.getState();
      await s.setNodeData('seq', { patterns: [{ id: 'a', name: 'A pattern with a long title', length: 8, loop: true, notes }], slots: ['a'], clips: [] });
      s.openPattern('seq', 'a');
    }, original);
    await menu('Pattern settings');
    await editor.getByLabel('Pattern name').fill('Main melody');
    await synced();
    assert.equal((await stored()).patterns[0].name, 'Main melody');
    await editor.getByLabel('Pattern name').press('Escape');
    await editor.getByRole('button', { name: 'Preview pattern', exact: true }).click();
    await page.waitForFunction(() => window.__editor.getState().engineStatus?.sequencing?.lanes.seq?.mode === 1);
    await menu('Note properties');
    await editor.getByLabel('Velocity', { exact: true }).fill('64');
    await editor.getByLabel('Velocity', { exact: true }).press('Escape');
    await synced();
    assert.equal((await stored()).patterns[0].notes[0].velocity, 64);
    assert.equal(await page.evaluate(() => window.__editor.getState().engineStatus.sequencing.lanes.seq.mode), 1);
    assert.ok((await editor.getByRole('toolbar').boundingBox()).height < 60);
    await page.screenshot({ path: path.join(artifacts, 'compact-pattern-editor.png') });
    await editor.getByRole('button', { name: 'Stop preview', exact: true }).click();
    await page.waitForFunction(() => window.__editor.getState().engineStatus?.sequencing?.lanes.seq?.mode === 2);
    await editor.getByRole('button', { name: 'Close editor', exact: true }).click();
    await page.setViewportSize({ width: 1777, height: 994 });
    await page.evaluate(async () => {
      const s = window.__editor.getState();
      const notes = Array.from({ length: 4 }, (_, i) => [
        { beat: i * 16, duration: 8, note: 48, velocity: 90, channel: 0 },
        { beat: i * 16 + 8, duration: 4, note: 56, velocity: 100, channel: 0 },
        { beat: i * 16 + 12, duration: 4, note: 49, velocity: 80, channel: 0 },
      ]).flat();
      await s.setNodeData('seq', { patterns: [{ id: 'a', name: '64-beat pattern', length: 64, loop: true, notes }], slots: ['a'], clips: [] });
      s.openPattern('seq', 'a');
    });
    await editor.getByRole('button', { name: 'Fit view', exact: true }).click();
    assert.deepEqual(await piano.locator('.piano-ruler-label').allTextContents(), Array.from({ length: 17 }, (_, i) => String(i * 4)));
    assert.equal(await piano.locator('[data-beat]').count(), 68);
    await page.screenshot({ path: path.join(artifacts, '64-beat-grid.png') });
    await editor.getByRole('button', { name: 'Preview pattern', exact: true }).click();
    await page.waitForFunction(() => window.__editor.getState().engineStatus?.sequencing?.lanes.seq?.mode === 1);
    const transfers = () => page.evaluate(() => ({ suspends: window.__audioSuspends, plans: window.__planTransfers, sequences: window.__sequenceTransfers, frame: Number(window.__editor.getState().engineStatus.frame) }));
    const beforeDrag = await transfers();
    const longNotes = (await stored()).patterns[0].notes;
    const from = await point(8.5, 56);
    await page.mouse.move(from.x, from.y); await page.mouse.down();
    for (let i = 1; i <= 6; i++) {
      const to = await point(8.5 + i * .5, 56);
      await page.mouse.move(to.x, to.y); await page.waitForTimeout(90);
    }
    await page.mouse.up(); await synced();
    await page.waitForFunction(frame => Number(window.__editor.getState().engineStatus.frame) > frame, beforeDrag.frame);
    const afterDrag = await transfers();
    assert.equal(afterDrag.suspends, beforeDrag.suspends, 'Moving notes must not suspend browser audio');
    assert.equal(afterDrag.plans, beforeDrag.plans, 'Moving notes must not install a new DSP graph');
    assert.ok(afterDrag.sequences >= beforeDrag.sequences + 2, 'Live drag must apply note-only updates');
    assert.equal((await stored()).patterns[0].notes[1].beat, 11);
    await undo(); await synced(); assert.deepEqual((await stored()).patterns[0].notes, longNotes);
    assert.equal((await transfers()).suspends, beforeDrag.suspends, 'Undo must keep browser audio running');
    checks.push('64-beat Fit view has regular beat lines and labels; live drags and undo update notes without graph installs or audio suspensions');
    await editor.getByRole('button', { name: 'Stop preview', exact: true }).click();
    await page.waitForFunction(() => window.__editor.getState().engineStatus?.sequencing?.lanes.seq?.mode === 2);
    await editor.getByRole('button', { name: 'Close editor', exact: true }).click();
    await page.evaluate(() => window.__editor.getState().stop());
    await require('./pattern-navigation-checks.cjs')(page);
    checks.push('bank menus rename and edit a running Live pattern; workspace navigation flushes edits and retains conflicts');
    assert.deepEqual(errors, []);
    console.log(JSON.stringify({ checks, artifacts }, null, 2));
  } catch (error) {
    if (page) await page.screenshot({ path: path.join(artifacts, 'failure.png') }).catch(() => {});
    console.error({ checks, log }); throw error;
  } finally { await browser?.close(); server?.kill(); }
})().catch(error => { console.error(error); process.exitCode = 1; });
