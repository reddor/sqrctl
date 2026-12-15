const { spawn } = require('node:child_process');
const path = require('node:path');
const fs = require('node:fs/promises');
const http = require('node:http');
const assert = require('node:assert/strict');
const { chromium } = require('playwright');
const root = path.resolve(__dirname, '../..'), native = process.argv[2];
const port = native ? 5226 : 5225, url = `http://127.0.0.1:${port}`;
const node = (id, type, parent = 'root', parameters = {}, name = '', data = {}, position = [0, 0]) => ({ op: 'node.create', id, type, parent, parameters, name, data, metadata: { 'org.example.editor': { position } } });
const wire = (id, from, to, input = 'in', output = 'out') => ({ op: 'connect', id, from, to, input, output });
const setRange = (locator, value) => locator.evaluate((input, next) => {
  Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set.call(input, next);
  input.dispatchEvent(new Event('input', { bubbles: true }));
  input.dispatchEvent(new Event('change', { bubbles: true }));
}, String(value));
(async () => {
  let browser, page, log = '';
  const server = native ? spawn(native, ['--port', String(port), '--webroot', process.argv[3] || path.join(root, 'build/native/web'), '--live'], { windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'] })
    : spawn(process.execPath, [path.join(root, 'web/node_modules/vite/bin/vite.js'), '--port', String(port), '--strictPort'], { cwd: path.join(root, 'web'), windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'] });
  server.stdout.on('data', (data) => { log += data; }); server.stderr.on('data', (data) => { log += data; });
  try {
    for (let i = 0; i < 80; i++) {
      if (await new Promise((resolve) => http.get(url, (res) => { res.resume(); resolve(res.statusCode === 200); }).on('error', () => resolve(false)))) break;
      await new Promise((resolve) => setTimeout(resolve, 250));
    }
    browser = await chromium.launch({ headless: true, executablePath: process.env.SQRCTL_BROWSER || undefined, args: ['--autoplay-policy=no-user-gesture-required'] });
    page = await browser.newPage({ viewport: { width: 1600, height: 1080 } });
    const errors = []; page.on('pageerror', (e) => errors.push(e.message));
    if (native) await page.addInitScript(() => {
      localStorage.setItem(`sqrctl.recovery.v1:ws://${location.host}/sqrctl`, 'invalid old recovery');
      localStorage.setItem('sqrctl.recovery.v1:local', 'invalid old local recovery');
    });
    await require('./seed-local-patch.cjs')(page);
    await page.goto(url); await require('./activate-audio.cjs')(page);
    await page.waitForFunction(() => window.__editor?.getState().connected, null, { timeout: 45000 });
    const file = path.join(root, 'build/mixer-browser-example.json');
    await fs.writeFile(file, JSON.stringify({ operations: [
      { op: 'disconnect', id: 'mixer-master' }, node('silencer', 'gain', 'root', { gain: [0] }, 'Silent test output', {}, [850, 0]),
      wire('sum-chain', 'mixer-sum', 'silencer'), wire('master-chain', 'silencer', 'master', 'audio'),
      node('bass-group', 'group', 'root', {}, 'Bass', {}, [0, 0]),
      node('bass-osc', 'oscillator', 'bass-group', { frequency: [110, 110], amplitude: [.4, .2] }, 'Bass source', {}, [0, 0]),
      node('bass', 'mixer.channel', 'bass-group', {}, '', {}, [480, 0]), wire('bass-wire', 'bass-osc', 'bass'),
      node('lead-group', 'group', 'root', {}, 'Lead', {}, [0, 160]),
      node('lead-osc', 'oscillator', 'lead-group', { frequency: [330, 440], amplitude: [.15, .25] }, 'Lead source'),
      node('lead', 'mixer.channel', 'lead-group', {}, '', {}, [480, 0]), wire('lead-wire', 'lead-osc', 'lead'),
      node('reverb', 'mixer.sendto', 'root', {}, 'Reverb', {}, [430, 150]),
    ] }));
    page.once('dialog', dialog => dialog.accept());
    await page.getByLabel('Open project file').setInputFiles(file);
    const panel = page.getByRole('region', { name: 'Global mixer', exact: true });
    const bass = page.locator('[data-mixer-id="bass"]'), lead = page.locator('[data-mixer-id="lead"]');
    assert.equal(await page.getByRole('button', { name: 'Mixer', exact: true }).getAttribute('aria-expanded'), 'false');
    await page.getByRole('button', { name: 'Mixer', exact: true }).click();
    await bass.getByRole('button', { name: 'Bass', exact: true }).waitFor();
    const toolbar = page.locator('.toolbar');
    assert.equal(await page.locator('.mixer-toolbar').count(), 0);
    if (native) {
      await toolbar.getByRole('button', { name: 'Connect to engine', exact: true }).click();
      const connectDialog = page.getByRole('dialog', { name: 'Connect to engine', exact: true });
      assert.equal(await connectDialog.getByLabel('Transport', { exact: true }).inputValue(), 'ws');
      assert.equal(await connectDialog.getByLabel('URL', { exact: true }).inputValue(), `ws://127.0.0.1:${port}/sqrctl`);
      await connectDialog.getByRole('button', { name: 'Cancel', exact: true }).click();
    } else assert.equal(await toolbar.getByRole('button', { name: 'Connect to engine', exact: true }).count(), 0);
    const position = toolbar.getByLabel('Play position in beats', { exact: true });
    const waitBeat = (beat) => page.waitForFunction((expected) => Math.abs(window.__editor.getState().engineStatus.beat - expected) < .001, beat);
    await toolbar.getByRole('button', { name: 'Stop', exact: true }).click();
    await page.waitForFunction(() => window.__editor.getState().engineStatus.playing === false);
    await toolbar.getByRole('button', { name: 'Return to start', exact: true }).click(); await waitBeat(0);
    await toolbar.getByRole('button', { name: 'Back one beat', exact: true }).click(); await waitBeat(0);
    await toolbar.getByRole('button', { name: 'Forward one beat', exact: true }).click(); await waitBeat(1);
    await position.fill('12.5'); await position.press('Enter'); await waitBeat(12.5);
    await toolbar.getByRole('button', { name: 'Back one beat', exact: true }).click(); await waitBeat(11.5);
    await toolbar.getByRole('button', { name: 'Forward one beat', exact: true }).click(); await waitBeat(12.5);
    await toolbar.getByLabel('Tempo', { exact: true }).fill('60');
    await page.waitForFunction(() => Math.abs(window.__editor.getState().engineStatus.tempo - 60) < .01);
    await toolbar.getByRole('button', { name: 'Play', exact: true }).click();
    await page.waitForFunction(() => window.__editor.getState().engineStatus.playing && Number(document.querySelector('[aria-label="Play position in beats"]').value) > 12.7);
    await toolbar.getByRole('button', { name: 'Stop', exact: true }).click();
    await page.waitForFunction(() => window.__editor.getState().engineStatus.playing === false);
    const stoppedPosition = await position.inputValue();
    await page.waitForTimeout(220); assert.equal(await position.inputValue(), stoppedPosition);
    await toolbar.getByRole('button', { name: 'Return to start', exact: true }).click(); await waitBeat(0);
    if (native) {
      assert.equal(await page.locator('.recovery-banner').count(), 0, 'WebSocket ignores both old remote and local recovery copies');
      assert.equal(await page.evaluate(() => window.__editor.getState().autosavedAt), null);
      const peer = await browser.newPage(); await peer.goto(url);
      await peer.waitForFunction(() => window.__editor?.getState().connected);
      await peer.getByRole('button', { name: 'Play', exact: true }).click();
      await page.waitForFunction(() => document.querySelector('[aria-label="Play"]').getAttribute('aria-pressed') === 'true');
      await peer.getByRole('button', { name: 'Stop', exact: true }).click();
      await page.waitForFunction(() => document.querySelector('[aria-label="Play"]').getAttribute('aria-pressed') === 'false');
      await peer.close();
    }
    await page.screenshot({ path: path.join(root, `build/transport-${native ? 'native' : 'wasm'}.png`) });
    const panelBox = await panel.boundingBox(), graphBox = await page.locator('.workspace-content > .body').boundingBox();
    assert.ok(panelBox.y + panelBox.height <= graphBox.y + 1, 'Mixer is above the graph');
    const scroller = panel.locator('.mixer-console');
    const scrollState = () => scroller.evaluate((el) => ({ top: el.scrollTop, remaining: el.scrollHeight - el.clientHeight - el.scrollTop, height: el.clientHeight }));
    await page.waitForFunction(() => { const el = document.querySelector('.mixer-console'); return el.scrollTop > 0 && Math.abs(el.scrollHeight - el.clientHeight - el.scrollTop) < 1; });
    const defaultControls = await bass.locator('.mixer-strip-controls').boundingBox(), viewportBox = await scroller.boundingBox(), headerBox = await bass.locator('.mixer-strip-header').boundingBox();
    assert.ok(Math.abs(headerBox.y - viewportBox.y) <= 1, 'The channel header stays at the top of the viewport');
    assert.ok(Math.abs(defaultControls.y - headerBox.y - headerBox.height) <= 1, 'Only the header and regular controls are shown initially');
    assert.ok((await bass.locator('.mixer-sends').boundingBox()).y < viewportBox.y, 'Aux knobs are above the initial viewport');
    const auxBox = await panel.locator('[data-mixer-id="reverb"]').boundingBox(), mainBox = await panel.locator('.mixer-sum').boundingBox();
    assert.ok((await panel.locator('.mixer-spacer').boundingBox()).width > 100, 'Free space separates channels from aux buses');
    assert.ok(Math.abs(auxBox.x + auxBox.width - mainBox.x) <= 1, 'Aux buses sit immediately before Main');
    assert.ok(Math.abs(auxBox.height - (await bass.boundingBox()).height) <= 1 && Math.abs(mainBox.height - auxBox.height) <= 1, 'Regular, aux, and Main strips have equal full heights');
    assert.equal(await panel.locator('.mixer-sum-hint').count(), 0, 'The redundant footer labels are removed');
    const resize = panel.getByRole('separator', { name: 'Resize mixer' });
    await resize.press('ArrowDown');
    assert.ok((await panel.boundingBox()).height > panelBox.height, 'Dragging the bottom edge down enlarges the mixer');
    assert.ok(Math.abs((await scrollState()).remaining) < 1, 'Resizing keeps the regular controls in view');
    await resize.press('ArrowUp');
    await resize.press('ArrowUp');
    assert.ok(Math.abs((await panel.boundingBox()).height - panelBox.height) <= 1, 'The minimum height fits all regular controls');
    await scroller.hover(); await page.mouse.wheel(0, -500);
    await page.waitForFunction(() => document.querySelector('.mixer-console').scrollTop === 0);
    await page.waitForTimeout(200);
    assert.equal((await scrollState()).top, 0, 'Meter updates preserve the user scroll position');
    assert.ok(Math.abs((await bass.locator('.mixer-strip-header').boundingBox()).y - headerBox.y) <= 1, 'The header remains fixed when the sends are revealed');
    await scroller.evaluate((el) => { el.scrollTop = el.scrollHeight; });
    assert.ok((await bass.boundingBox()).width <= 90, 'Compact DAW channel strip');
    await page.waitForFunction(() => Number(document.querySelector('[data-mixer-id="bass"] [aria-label="Left output level"]')?.getAttribute('aria-valuenow')) > -20);
    for (const view of ['Arrange', 'Live']) {
      await toolbar.getByRole('button', { name: view, exact: true }).click();
      assert.equal(await page.locator('.react-flow').count(), 0, 'The patch graph is unmounted');
      await bass.getByRole('button', { name: 'Mute channel' }).click();
      await page.waitForFunction(() => ['Left', 'Right'].every(side =>
        Number(document.querySelector(`[data-mixer-id="bass"] [aria-label="${side} output level"]`)?.getAttribute('aria-valuenow')) === -60));
      await bass.getByRole('button', { name: 'Mute channel' }).click();
      await page.waitForFunction(() => ['Left', 'Right'].every(side =>
        Number(document.querySelector(`[data-mixer-id="bass"] [aria-label="${side} output level"]`)?.getAttribute('aria-valuenow')) > -20));
      await toolbar.getByRole('button', { name: 'Mixer', exact: true }).click();
      assert.equal(await panel.count(), 0);
      await toolbar.getByRole('button', { name: 'Mixer', exact: true }).click();
      await page.waitForFunction(() => Number(document.querySelector('[data-mixer-id="bass"] [aria-label="Left output level"]')?.getAttribute('aria-valuenow')) > -20);
    }
    await toolbar.getByRole('button', { name: 'Patch', exact: true }).click();
    await page.locator('.react-flow').waitFor();
    const levels = await bass.getByRole('meter').evaluateAll((meters) => meters.map((m) => Number(m.getAttribute('aria-valuenow'))));
    assert.ok(levels[0] > levels[1] + 4, 'Independent left/right RMS meters');
    await bass.getByRole('button', { name: 'Solo channel' }).click();
    await page.waitForFunction(() => Number(document.querySelector('[data-mixer-id="lead"] [aria-label="Left output level"]')?.getAttribute('aria-valuenow')) === -60);
    await bass.getByRole('button', { name: 'Solo channel' }).click();
    await bass.getByRole('button', { name: 'Mute channel' }).click();
    await page.waitForFunction(() => Number(document.querySelector('[data-mixer-id="bass"] [aria-label="Left output level"]')?.getAttribute('aria-valuenow')) === -60);
    assert.ok(await bass.locator('.mixer-input-light').evaluate((e) => e.classList.contains('active')));
    await bass.getByRole('button', { name: 'Mute channel' }).click();
    await bass.getByLabel('Channel level', { exact: true }).press('End');
    await bass.getByRole('button', { name: 'Clear clipping indicator', pressed: true }).waitFor();
    await setRange(bass.getByLabel('Channel level', { exact: true }), 0);
    await page.waitForTimeout(180);
    await bass.getByRole('button', { name: 'Clear clipping indicator' }).click();
    assert.equal(await bass.getByRole('button', { name: 'Clear clipping indicator' }).getAttribute('aria-pressed'), 'false');
    const knob = bass.getByRole('slider', { name: 'Send to Reverb', exact: true });
    assert.equal(await knob.getAttribute('aria-valuenow'), '0');
    assert.equal(await lead.getByRole('slider', { name: 'Send to Reverb', exact: true }).getAttribute('aria-valuenow'), '0');
    await knob.press('End');
    await page.waitForFunction(() => window.__editor.getState().document.nodes.find(n => n.id === 'bass').parameters['send:reverb']?.[0] === 1);
    await page.getByRole('button', { name: /Undo/ }).click();
    await page.waitForFunction(() => !window.__editor.getState().document.nodes.find(n => n.id === 'bass').data.sends?.reverb);
    const knobBox = await knob.boundingBox();
    await page.mouse.move(knobBox.x + knobBox.width / 2, knobBox.y + knobBox.height / 2);
    await page.mouse.down();
    await page.mouse.move(knobBox.x + knobBox.width / 2, knobBox.y + knobBox.height / 2 - 50, { steps: 5 });
    await page.mouse.up();
    await page.waitForFunction(() => Math.abs(window.__editor.getState().document.nodes.find(n => n.id === 'bass').parameters['send:reverb']?.[0] - .5) < .01);
    await page.getByRole('button', { name: /Undo/ }).click();
    await page.waitForFunction(() => !window.__editor.getState().document.nodes.find(n => n.id === 'bass').data.sends?.reverb);
    await knob.press('End');
    await bass.getByRole('button', { name: 'Send tap to Reverb', exact: true }).click();
    await page.waitForFunction(() => Number(document.querySelector('[data-mixer-id="reverb"] [aria-label="Left output level"]')?.getAttribute('aria-valuenow')) > -35);
    await bass.getByRole('button', { name: 'Bass', exact: true }).click();
    await page.waitForFunction(() => window.__editor.getState().currentGroup === 'bass-group');
    await page.getByRole('button', { name: /fit view/i }).click();
    const copy = await page.evaluate(async () => {
      const state = window.__editor.getState(); state.copySelection(['bass-group']);
      await state.pasteSelection([0, 320], 'root');
      const doc = window.__editor.getState().document;
      const group = doc.nodes.find((n) => n.type === 'group' && n.id !== 'bass-group' && n.name === 'Bass');
      const channel = doc.nodes.find((n) => n.type === 'mixer.channel' && n.parent === group.id);
      const sendTarget = Object.keys(channel.data.sends)[0];
      await window.__editor.getState().renameNode(group.id, 'Bass double');
      return { channel: channel.id, sendTarget, group: group.id };
    });
    assert.notEqual(copy.channel, 'bass'); assert.equal(copy.sendTarget, 'reverb');
    assert.equal(await page.evaluate(() => window.__editor.getState().document.nodes.filter(n => n.type === 'mixer.sendto').length), 1);
    const copied = page.locator(`[data-mixer-id="${copy.channel}"]`);
    await copied.getByRole('button', { name: 'Bass double', exact: true }).waitFor();
    await copied.getByRole('button', { name: 'Mute channel' }).click();
    assert.equal(await bass.getByRole('button', { name: 'Mute channel' }).getAttribute('aria-pressed'), 'false');
    await scroller.evaluate((el) => { el.scrollTop = el.scrollHeight; });
    await page.screenshot({ path: path.join(root, `build/mixer-${native ? 'native' : 'wasm'}.png`) });
    await panel.screenshot({ path: path.join(root, `build/mixer-panel-${native ? 'native' : 'wasm'}.png`) });
    await resize.press('End');
    const fullPanelHeight = (await panel.boundingBox()).height;
    await resize.press('ArrowDown');
    assert.ok(Math.abs((await panel.boundingBox()).height - fullPanelHeight) <= 1, 'The panel cannot grow beyond one complete strip');
    assert.ok(Math.abs((await scrollState()).height - (await bass.boundingBox()).height) <= 1, 'Fully expanded viewport fits the strip without blank space');
    await panel.screenshot({ path: path.join(root, `build/mixer-expanded-${native ? 'native' : 'wasm'}.png`) });
    await resize.press('Home');
    await page.setViewportSize({ width: 360, height: 900 });
    await toolbar.screenshot({ path: path.join(root, `build/transport-narrow-${native ? 'native' : 'wasm'}.png`) });
    await page.waitForFunction(() => { const el = document.querySelector('.mixer-console'); return el.scrollWidth > el.clientWidth; });
    assert.ok((await panel.locator('.mixer-spacer').boundingBox()).width <= 1, 'The gap disappears on narrow screens');
    await scroller.evaluate((el) => { el.scrollLeft = el.scrollWidth; });
    const narrowViewport = await scroller.boundingBox(), narrowAux = await panel.locator('[data-mixer-id="reverb"]').boundingBox(), narrowMain = await panel.locator('.mixer-sum').boundingBox();
    assert.ok(narrowMain.x >= narrowViewport.x && narrowMain.x + narrowMain.width <= narrowViewport.x + narrowViewport.width, 'Main remains visible during horizontal scrolling');
    assert.ok(narrowAux.x >= narrowViewport.x && narrowAux.x + narrowAux.width <= narrowMain.x + 1, 'Horizontal scrolling reaches the aux channels');
    assert.ok(Math.abs((await scrollState()).remaining) < 1, 'Horizontal overflow preserves the bottom scroll position');
    await page.setViewportSize({ width: 1600, height: 1080 });
    await page.evaluate(async () => { await window.__editor.getState().deleteNode('reverb'); });
    await page.waitForFunction(() => window.__editor.getState().document.nodes.filter((n) => n.type === 'mixer.channel').every((n) => !n.data.sends?.reverb && !n.parameters['send:reverb']));
    await page.waitForFunction(() => { const el = document.querySelector('.mixer-resize'); return el.getAttribute('aria-valuemin') === el.getAttribute('aria-valuemax'); });
    await page.getByRole('button', { name: /Undo/ }).click();
    await page.waitForFunction(() => window.__editor.getState().document.nodes.some((n) => n.id === 'reverb'));
    await toolbar.getByRole('button', { name: 'Mixer', exact: true }).click();
    assert.equal(await panel.locator('.mixer-console').count(), 0);
    await toolbar.getByRole('button', { name: 'Mixer', exact: true }).click();
    await bass.getByRole('meter').first().waitFor();
    assert.ok(Math.abs((await scrollState()).remaining) < 1, 'Reopening starts at the regular controls');
    assert.deepEqual(errors, []);
    assert.equal(await page.evaluate(() => window.__editor.getState().lastError), null);
    console.log(`PASS ${native ? 'native WebSocket' : 'WASM'} transport and mixer: beat clock/seek/tempo/playback, connection URL, recovery policy, top layout, stereo RMS across Patch/Arrange/Live, mute/solo, clip hold/reset, faders, aux knobs/undo, independent copies, bus deletion/undo, and visibility`);
  } catch (error) {
    console.error(log);
    if (page) { console.error(await page.evaluate(() => ({ error: window.__editor?.getState().lastError, connected: window.__editor?.getState().connected }))); await page.screenshot({ path: path.join(root, 'build/mixer-failure.png') }); }
    throw error;
  } finally { if (browser) await browser.close(); server.kill(); }
})().catch((error) => { console.error(error); process.exitCode = 1; });
