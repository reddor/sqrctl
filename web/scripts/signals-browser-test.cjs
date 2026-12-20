// Real engine regression coverage for wired automation and the feedback example.
const { spawn } = require('node:child_process');
const http = require('node:http');
const path = require('node:path');
const fs = require('node:fs/promises');
const assert = require('node:assert/strict');
const { chromium } = require('playwright');
const webRoot = path.resolve(__dirname, '..');
const url = 'http://127.0.0.1:5211';
(async () => {
  let browser, page, log = '';
  const server = spawn(process.execPath, [path.join(webRoot, 'node_modules/vite/bin/vite.js'), '--port', '5211', '--strictPort'], { cwd: webRoot, windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'] });
  server.stdout.on('data', (data) => { log += data; }); server.stderr.on('data', (data) => { log += data; });
  try {
    for (let i = 0; i < 60; i++) {
      if (await new Promise((resolve) => http.get(url, (res) => { res.resume(); resolve(res.statusCode === 200); }).on('error', () => resolve(false)))) break;
      await new Promise((resolve) => setTimeout(resolve, 250));
    }
    browser = await chromium.launch({ headless: true, executablePath: process.env.SQRCTL_BROWSER || undefined, args: ['--autoplay-policy=no-user-gesture-required'] });
    page = await browser.newPage({ viewport: { width: 1800, height: 1100 } });
    const errors = [];
    page.on('pageerror', (error) => errors.push(error.message));
    await require('./seed-local-patch.cjs')(page);
    await page.goto(url);
    await require('./activate-audio.cjs')(page);
    await page.waitForFunction(() => window.__editor?.getState().connected && window.__editor.getState().document?.nodes.some((n) => n.type === 'master'), null, { timeout: 40000 });
    const state = () => page.evaluate(() => ({ document: window.__editor.getState().document, error: window.__editor.getState().lastError }));
    const select = async (id) => { await page.evaluate((id) => window.__editor.getState().select(id), id); await page.waitForFunction((id) => window.__editor.getState().selected === id, id); };
    page.once('dialog', dialog => dialog.accept());
    await page.getByLabel('Open project file').setInputFiles(path.join(webRoot, '../examples/feedback-delay.json'));
    await page.waitForSelector('[data-id="echo"]');
    await page.getByRole('button', { name: /fit view/i }).click();
    await page.getByRole('button', { name: 'Play', exact: true }).click();
    await page.waitForFunction(() => window.__editor.getState().playing);
    await page.getByRole('button', { name: 'Stop', exact: true }).click();
    // Let the selection layout settle before double-clicking the group header.
    await page.locator('[data-id="echo"] .head').click();
    await page.locator('[data-id="echo"] .head').dblclick();
    await page.waitForSelector('[data-id="memory"]');
    await page.getByRole('button', { name: /fit view/i }).click();
    await select('memory');
    assert.equal(await page.getByRole('spinbutton', { name: 'Channels', exact: true }).inputValue(), '2');
    await page.getByText(/Outputs its input 32 samples later/).waitFor();
    await page.screenshot({ path: path.join(webRoot, '../build/feedback-delay-editor.png') });
    await page.evaluate(() => window.__editor.getState().navigateToGroup('root'));
    await select('echo-motion');
    assert.equal(await page.getByLabel('Automation target').count(), 0);
    await require('./pattern-editor-checks.cjs')({ page, state, webRoot });

    // The signal can be grouped across a wire, copied alone and packaged in a preset.
    await page.evaluate(async () => {
      const s = window.__editor.getState();
      s.copySelection(['echo-motion']); await s.pasteSelection([0, 600]);
      await s.groupSelection(['echo-motion']);
    });
    let current = await state(); assert.equal(current.error, null);
    const group = current.document.nodes.find((n) => n.id === 'echo-motion').parent;
    const capture = await page.evaluate((id) => window.__editor.getState().capturePreset(id), group);
    assert.ok(capture.preset.graph.nodes.some((n) => n.type === 'automation' && !n.data.target));
    await page.evaluate(async (id) => { const s = window.__editor.getState(); await s.ungroup(id); }, group);
    assert.equal((await state()).error, null);

    // A new automation node is valid even when the canvas contains no target.
    await page.evaluate(async () => { const s = window.__editor.getState(); await s.deleteSelection(s.document.nodes.filter((n) => n.parent === 'root').map((n) => n.id)); s.navigateToGroup('root'); });
    await page.locator('.palette-item').filter({ has: page.locator('.type', { hasText: /^automation$/ }) }).click();
    await page.waitForFunction(() => window.__editor.getState().document.nodes.some((n) => n.type === 'automation' && !n.data.target));
    await page.getByRole('button', { name: 'Presets', exact: true }).click();
    await page.getByLabel('Search presets').fill('Feedback delay');
    await page.getByRole('button', { name: 'Insert Feedback delay', exact: true }).click();
    await page.waitForFunction(() => window.__editor.getState().document.nodes.some((n) => n.type === 'feedback'));
    assert.equal((await state()).error, null); assert.deepEqual(errors, []);
    console.log('PASS feedback example, hierarchy, stereo automation output, standalone copy, grouping, preset capture, curve drawing, piano roll, duration/velocity, empty patterns, conflicts and undo, empty-canvas creation and feedback preset insertion');
  } catch (error) {
    if (page) { console.error(await page.evaluate(() => ({ error: window.__editor?.getState().lastError, group: window.__editor?.getState().currentGroup }))); await page.screenshot({ path: path.join(webRoot, '../build/signals-failure.png') }); }
    console.error(log); throw error;
  } finally { if (browser) await browser.close(); server.kill(); }
})().catch((error) => { console.error(error); process.exitCode = 1; });
