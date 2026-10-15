// Windows only; build the native VST3 fixture and editor first. The graph stays
// disconnected from master, so this checks live hosting without audible output.
const { spawn } = require('node:child_process');
const path = require('node:path');
const assert = require('node:assert/strict');
const { chromium } = require('playwright');

(async () => {
  const root = path.resolve(__dirname, '../..');
  const executable = process.argv[2] || path.join(root, 'build/native/sqrctl_webserver.exe');
  const webroot = process.argv[3] || path.join(root, 'build/vst3-web');
  const configuration = path.basename(path.dirname(executable));
  const fixtures = process.argv[4] || path.join(root, 'build/native/vst3-fixtures',
    ['Release', 'Debug', 'RelWithDebInfo', 'MinSizeRel'].includes(configuration) ? configuration : '');
  const server = spawn(executable, ['--port', '0', '--webroot', webroot, '--live', '--run-seconds', '60'], {
    windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'],
    env: { ...process.env, SQRCTL_VST3_PATH: fixtures },
  });
  let browser, page, log = '';
  server.stderr.on('data', data => log += data);
  try {
    const endpoint = await new Promise((resolve, reject) => {
      const timer = setTimeout(() => reject(new Error(`Server startup timed out: ${log}`)), 15000);
      let output = '';
      server.on('error', reject);
      server.on('exit', code => { clearTimeout(timer); reject(new Error(`Server exited ${code}: ${log}`)); });
      server.stdout.on('data', data => {
        output += data;
        const match = output.match(/http:\/\/127\.0\.0\.1:\d+/);
        if (match) { clearTimeout(timer); resolve(match[0]); }
      });
    });
    browser = await chromium.launch({ headless: true, executablePath: process.env.SQRCTL_BROWSER || undefined });
    const context = await browser.newContext();
    page = await context.newPage(); const errors = [];
    let firstFrame = false, frames = 0, bytes = 0;
    page.on('websocket', socket => socket.on('framereceived', ({ payload }) => {
      try {
        const image = JSON.parse(String(payload)).result?.image;
        if (typeof image === 'string') { frames++; bytes += Buffer.byteLength(payload); }
        if (typeof image === 'string' && !firstFrame) {
          firstFrame = true;
          require('node:fs').writeFileSync(path.join(path.dirname(executable), 'vst3-frame.jpg'), Buffer.from(image.split(',')[1], 'base64'));
        }
      } catch {}
    }));
    page.on('pageerror', e => errors.push(e.message));
    await page.goto(endpoint);
    await require('./activate-audio.cjs')(page);
    await page.waitForFunction(() => window.__editor?.getState().connected);
    await page.evaluate(async () => {
      const state = window.__editor.getState();
      if (!state.types.has('vst3')) throw new Error('Native VST3 type missing');
      await state.createNode('vst3', [120, 120]);
    });
    await page.getByRole('button', { name: 'Find installed plugins', exact: true }).click();
    const picker = page.getByRole('combobox', { name: 'VST3 plugin', exact: true });
    await page.waitForFunction(() => [...document.querySelectorAll('select[aria-label="VST3 plugin"] option')].some(o => o.textContent === 'SQRCTL Test Gain'));
    const id = await picker.locator('option').evaluateAll(options => options.find(o => o.textContent === 'SQRCTL Test Gain').value);
    await picker.selectOption(id);
    await page.getByRole('button', { name: 'Load plugin', exact: true }).click();
    await page.waitForFunction(() => window.__editor.getState().document.nodes.some(n => n.type === 'vst3' && n.data.plugin));
    await page.getByRole('heading', { name: 'Gain', exact: true }).waitFor();
    const gain = page.getByRole('spinbutton', { name: 'Gain value', exact: true });
    await gain.fill('0.25'); await gain.press('Enter');
    await page.waitForFunction(() => window.__editor.getState().document.nodes.find(n => n.type === 'vst3')?.parameters.p7?.[0] === .25);
    await page.getByRole('button', { name: 'Show available parameters', exact: true }).click();
    await page.getByText('Plugin latency: 0 samples (uncompensated).', { exact: true }).waitFor();
    await page.getByRole('button', { name: 'Open plugin UI', exact: true }).click();
    const surface = page.getByRole('application', { name: 'Remote plugin editor', exact: true });
    await surface.waitFor({ state: 'visible' });
    await page.waitForFunction(() => {
      const c = document.querySelector('canvas[aria-label="Remote plugin editor"]');
      if (!c || c.width !== 480) return false;
      const green = c.getContext('2d').getImageData(40, 100, 1, 1).data;
      const background = c.getContext('2d').getImageData(400, 100, 1, 1).data;
      return green[1] > 150 && green[0] < 70 && background[0] < 50 && background[1] < 60;
    });
    const rect = await surface.boundingBox();
    await page.mouse.move(rect.x + rect.width * .25, rect.y + rect.height * .5);
    // Exercise native TrackMouseEvent without clicking, including leaving and
    // reentering. Yellow is WM_MOUSEHOVER; dark means WM_MOUSELEAVE/release.
    const hoverColor = yellow => {
      const c = document.querySelector('canvas[aria-label="Remote plugin editor"]');
      const p = c.getContext('2d').getImageData(32, 200, 1, 1).data;
      return yellow ? p[0] > 200 && p[1] > 150 : p[0] < 50 && p[1] < 60;
    };
    await page.waitForFunction(hoverColor, true);
    await page.mouse.move(rect.x - 5, rect.y + 120);
    await page.waitForFunction(hoverColor, false);
    await page.mouse.move(rect.x + rect.width * .25, rect.y + rect.height * .5);
    await page.waitForFunction(hoverColor, true);
    await page.evaluate(() => window.dispatchEvent(new Event('blur')));
    await page.waitForFunction(hoverColor, false);
    await page.mouse.move(rect.x + rect.width * .3, rect.y + rect.height * .5);
    await page.waitForFunction(hoverColor, true);
    await page.mouse.down();
    await page.mouse.move(rect.x + rect.width * .75, rect.y + rect.height * .5, { steps: 8 });
    await page.mouse.up();
    await page.waitForFunction(hoverColor, true); // Normal capture release must not end hover.
    await page.mouse.move(rect.x + rect.width * .75 + 1, rect.y + rect.height * .5);
    await page.waitForFunction(hoverColor, true); // Rearm even for a small movement after hover.
    await page.waitForFunction(() => Math.abs(window.__editor.getState().document.nodes.find(n => n.type === 'vst3').parameters.p7[0] - .75) < .01);
    await surface.press('ArrowUp');
    await page.waitForFunction(() => Math.abs(window.__editor.getState().document.nodes.find(n => n.type === 'vst3').parameters.p7[0] - .85) < .01);
    await surface.press('r');
    await page.waitForFunction(() => document.querySelector('canvas[aria-label="Remote plugin editor"]').width === 640);
    // Confirm fresh captured pixels, not just parameter protocol changes.
    await page.waitForFunction(() => {
      const c = document.querySelector('canvas[aria-label="Remote plugin editor"]');
      return c.getContext('2d').getImageData(500, 100, 1, 1).data[1] > 150;
    });
    await page.screenshot({ path: path.join(path.dirname(executable), 'vst3-editor.png') });
    const resized = await surface.boundingBox();
    await page.mouse.move(resized.x + 100, resized.y + 100);
    await page.mouse.wheel(0, 120);
    await page.waitForFunction(() => Math.abs(window.__editor.getState().document.nodes.find(n => n.type === 'vst3').parameters.p7[0] - .75) < .01);
    await page.setViewportSize({ width: 600, height: 640 });
    const scaled = await surface.boundingBox();
    assert.ok(scaled.width < 640, 'Editor should scale to a small viewport');
    await page.mouse.click(scaled.x + scaled.width * .625, scaled.y + scaled.height * .5);
    await page.waitForFunction(() => Math.abs(window.__editor.getState().document.nodes.find(n => n.type === 'vst3').parameters.p7[0] - .625) < .01);
    await page.getByRole('button', { name: 'Close plugin UI', exact: true }).click();
    // Closing releases the native view; another opening gets a fresh handle.
    await page.getByRole('button', { name: 'Open plugin UI', exact: true }).click();
    await surface.waitFor({ state: 'visible' });
    const saved = await page.evaluate(() => window.__editor.getState().saveDocument());
    assert.ok(Math.abs(JSON.parse(saved).nodes.find(n => n.type === 'vst3').parameters.p7[0] - .625) < .01);
    // Reload while the native view is open: socket loss must release ownership.
    await page.reload(); await require('./activate-audio.cjs')(page);
    await page.waitForFunction(() => window.__editor?.getState().connected);
    assert.ok(Math.abs(await page.evaluate(() => window.__editor.getState().document.nodes.find(n => n.type === 'vst3').parameters.p7[0]) - .625) < .01);
    await page.evaluate(() => {
      const state = window.__editor.getState(); state.select(state.document.nodes.find(n => n.type === 'vst3').id);
    });
    await page.getByRole('button', { name: 'Open plugin UI', exact: true }).click();
    await surface.waitFor({ state: 'visible' });
    await page.getByRole('button', { name: 'Close plugin UI', exact: true }).click();
    // The optional window has its own connection and must remain usable while
    // the patch editor changes selection, reloads, or is closed entirely.
    const popupEvent = page.waitForEvent('popup');
    await page.getByRole('button', { name: 'Open UI in new window', exact: true }).click();
    const popup = await popupEvent;
    popup.on('pageerror', e => errors.push(e.message));
    const popupSurface = popup.getByRole('application', { name: 'Remote plugin editor', exact: true });
    await popupSurface.waitFor({ state: 'visible' });
    assert.ok((await popup.title()).includes('SQRCTL Test Gain'));
    assert.equal(await popup.getByText('Nodes', { exact: true }).count(), 0, 'Popup should contain only the plugin UI');
    assert.equal(await popup.locator('header, .vst3-stream-info, button').count(), 0, 'Popup should have no surrounding controls or instructions');
    const popupBox = await popupSurface.boundingBox();
    assert.equal(popupBox.y, 0, 'Plugin should start at the top edge');
    assert.ok(Math.abs(popupBox.width - await popup.evaluate(() => innerWidth)) < 1, 'Plugin should use the available width');
    await page.getByRole('button', { name: 'Open UI in new window', exact: true }).click();
    assert.equal(page.context().pages().length, 2, 'Repeat clicks should focus the existing window');
    await page.evaluate(() => window.__editor.getState().select('master'));
    await popupSurface.press('ArrowUp');
    await page.waitForFunction(() => Math.abs(window.__editor.getState().document.nodes.find(n => n.type === 'vst3').parameters.p7[0] - .725) < .01);
    await page.reload(); await require('./activate-audio.cjs')(page);
    await page.waitForFunction(() => window.__editor?.getState().connected);
    await popupSurface.press('ArrowDown');
    await page.waitForFunction(() => Math.abs(window.__editor.getState().document.nodes.find(n => n.type === 'vst3').parameters.p7[0] - .625) < .01);
    // Refreshing the popup releases its old session and establishes a new one.
    await popup.reload(); await popupSurface.waitFor({ state: 'visible' });
    await popup.close();
    await page.evaluate(() => {
      const state = window.__editor.getState(); state.select(state.document.nodes.find(n => n.type === 'vst3').id);
    });
    // Simulate a popup blocker and ensure the regular dialog remains available.
    await page.evaluate(() => { window.__originalOpen = window.open; window.open = () => null; });
    await page.getByRole('button', { name: 'Open UI in new window', exact: true }).click();
    await page.getByRole('alert').filter({ hasText: 'browser blocked' }).waitFor();
    await page.evaluate(() => { window.open = window.__originalOpen; });
    await page.getByRole('button', { name: 'Open plugin UI', exact: true }).click();
    await surface.waitFor({ state: 'visible' });
    await page.getByRole('button', { name: 'Close plugin UI', exact: true }).click();
    const independentWindow = page.waitForEvent('popup');
    await page.getByRole('button', { name: 'Open UI in new window', exact: true }).click();
    const independent = await independentWindow;
    independent.on('pageerror', e => errors.push(e.message));
    const independentSurface = independent.getByRole('application', { name: 'Remote plugin editor', exact: true });
    await independentSurface.waitFor({ state: 'visible' });
    await page.close();
    await independentSurface.press('ArrowUp');
    await independent.waitForFunction(() => {
      const c = document.querySelector('canvas[aria-label="Remote plugin editor"]');
      return c.getContext('2d').getImageData(340, 100, 1, 1).data[1] > 150;
    });
    await independent.screenshot({ path: path.join(path.dirname(executable), 'vst3-popup.png') });
    await independent.close(); // Closing the browser window also releases ownership.
    page = await context.newPage(); page.on('pageerror', e => errors.push(e.message));
    await page.goto(endpoint); await require('./activate-audio.cjs')(page);
    await page.waitForFunction(() => window.__editor?.getState().connected);
    await page.waitForFunction(() => Math.abs(window.__editor.getState().document.nodes.find(n => n.type === 'vst3').parameters.p7[0] - .725) < .01);
    await page.evaluate(async () => {
      const state = window.__editor.getState();
      const editor = await state.openVst3Editor(state.document.nodes.find(n => n.type === 'vst3').id);
      await editor.frame(); await editor.close();
    });
    assert.deepEqual(errors, []);
    assert.equal(await page.evaluate(() => window.__editor.getState().lastError), null);
    console.log(`VST3 browser: stream/input, hover/leave, scaling, save, chrome-free popup independence/reload/close, popup blocking and disconnect passed (${frames} frames, ${(bytes / 1024).toFixed(0)} KiB).`);
  } catch (error) {
    if (page) console.error(await page.locator('.vst3-editor-dialog').innerText({ timeout: 1000 }).catch(() => ''), log);
    throw error;
  } finally {
    if (browser) await browser.close();
    if (server.exitCode === null) server.kill();
  }
})().catch(error => { console.error(error); process.exitCode = 1; });
