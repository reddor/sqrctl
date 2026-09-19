const { spawn } = require('node:child_process');
const http = require('node:http');
const path = require('node:path');
const fs = require('node:fs/promises');
const assert = require('node:assert/strict');
const { chromium } = require('playwright');
const webRoot = path.resolve(__dirname, '..'), url = 'http://127.0.0.1:5217';
const original = [
  { beat: 1, duration: .5, note: 60, velocity: 90, channel: 2 },
  { beat: 1.5, duration: .5, note: 64, velocity: 80, channel: 3 },
  { beat: 4, duration: 1, note: 67, velocity: 100, channel: 0 },
  { beat: 6, duration: .5, note: 72, velocity: 100, channel: 0 },
];
(async () => {
  let browser, page, log = '';
  const artifacts = path.join(webRoot, '../build/piano-roll');
  const server = spawn(process.execPath, [path.join(webRoot, 'node_modules/vite/bin/vite.js'), '--port', '5217', '--strictPort'], { cwd: webRoot, windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'] });
  server.stdout.on('data', c => log += c); server.stderr.on('data', c => log += c);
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
      const p = new DOMPoint(64 + beat / 8 * (width - 84), 24 + (72 - pitch + .5) * (height - 50) / 25).matrixTransform(svg.getScreenCTM());
      return { x: p.x, y: p.y };
    }, [beat, pitch]);
    const drag = async (from, to) => { await page.mouse.move(from.x, from.y); await page.mouse.down(); await page.mouse.move(to.x, to.y, { steps: 12 }); await page.mouse.up(); };
    await expectCount(4);
    const pitchRange = editor.getByLabel('Pitch range'), scrollBefore = await editor.locator('.pattern-content').evaluate(el => el.scrollTop);
    await piano.hover(); await page.mouse.wheel(0, 120);
    await page.waitForFunction(() => document.querySelector('[aria-label="Pitch range"]').textContent.startsWith('A2'));
    assert.equal(await editor.locator('.pattern-content').evaluate(el => el.scrollTop), scrollBefore);
    assert.equal(await editor.getByRole('button', { name: 'Apply changes', exact: true }).isDisabled(), true);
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
    await editor.getByLabel('Visible beats').selectOption('4');
    await piano.hover(); await page.keyboard.down('Shift'); await page.mouse.wheel(0, 400); await page.keyboard.up('Shift');
    await page.waitForFunction(() => Number(document.querySelector('[aria-label="Start beat"]').value) > 0);
    await page.keyboard.down('Control'); await page.mouse.wheel(0, -200); await page.keyboard.up('Control');
    await page.waitForFunction(() => Number(document.querySelector('[aria-label="Visible beats"]').value) < 4);
    checks.push('Escape cancels a gesture, select-all/delete/undo, horizontal scrolling and anchored zoom');
    await page.setViewportSize({ width: 900, height: 700 });
    await page.screenshot({ path: path.join(artifacts, 'piano-small.png') });
    assert.ok((await piano.boundingBox()).height >= 350);
    assert.ok((await editor.getByRole('button', { name: 'Apply changes', exact: true }).boundingBox()).y < 700);
    assert.deepEqual(errors, []);
    console.log(JSON.stringify({ checks, artifacts }, null, 2));
  } catch (error) {
    if (page) await page.screenshot({ path: path.join(artifacts, 'failure.png') }).catch(() => {});
    console.error({ checks, log }); throw error;
  } finally { await browser?.close(); server.kill(); }
})().catch(error => { console.error(error); process.exitCode = 1; });
