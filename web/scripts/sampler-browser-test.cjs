// Run against Vite/WASM, or pass a native server executable and built webroot.
const { spawn } = require('node:child_process');
const path = require('node:path');
const assert = require('node:assert/strict');
const { chromium } = require('playwright');

(async () => {
  const native = process.argv[2];
  const library = require('./library-checks.cjs');
  const folder = library.fixture();
  const server = native
    ? spawn(native, ['--port', '0', '--webroot', process.argv[3], '--sample-root', folder], { windowsHide: true })
    : spawn(process.execPath, [require.resolve('vite/package.json').replace('package.json', 'bin/vite.js'), '--port', '5244', '--strictPort'],
      { cwd: path.join(__dirname, '..'), windowsHide: true });
  let browser, page;
  const errors = [];
  server.stderr.on('data', data => process.stderr.write(data));
  try {
    const url = await new Promise((resolve, reject) => {
      const timer = setTimeout(() => reject(new Error('Server startup timeout')), 15000);
      server.on('error', reject);
      server.on('exit', code => reject(new Error('Server exited ' + code)));
      server.stdout.on('data', data => {
        const match = String(data).match(/http:\/\/127\.0\.0\.1:\d+/);
        if (match) { clearTimeout(timer); resolve(match[0]); }
      });
    });
    browser = await chromium.launch({ headless: true, executablePath: process.env.SQRCTL_BROWSER || undefined });
    page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
    page.setDefaultTimeout(7500);
    page.on('pageerror', e => errors.push(e.message));
    await require('./seed-local-patch.cjs')(page);
    await page.addInitScript(() => {
      const start = AudioBufferSourceNode.prototype.start;
      AudioBufferSourceNode.prototype.start = function (...args) {
        window.previewMeter = this.context.createAnalyser();
        this.connect(window.previewMeter);
        window.previewSource = this;
        return start.apply(this, args);
      };
      window.wavFile = (name, frames) => {
        const bytes = new ArrayBuffer(44 + 4 * frames), view = new DataView(bytes);
        const u32 = (offset, x) => view.setUint32(offset, x, true);
        u32(0, 0x46464952); u32(4, bytes.byteLength - 8); u32(8, 0x45564157);
        u32(12, 0x20746d66); u32(16, 16); u32(20, 0x20001); u32(24, 48000);
        u32(28, 192000); u32(32, 0x100004); u32(36, 0x61746164); u32(40, frames * 4);
        for (let i = 0; i < frames; i++) {
          const level = 20000 * Math.exp(-(i % 12000) / 5500);
          view.setInt16(44 + i * 4, level * Math.sin(i / 30), true);
          view.setInt16(46 + i * 4, level * Math.sin(i / 25) * .75, true);
        }
        const dt = new DataTransfer();
        dt.items.add(new File([bytes], name, { type: 'audio/wav' }));
        return dt;
      };
    });
    await page.goto(url);
    await require('./activate-audio.cjs')(page);
    const getSample = () => page.evaluate(() => window.__editor.getState().document.nodes.find(n => n.type === 'sample'));
    const drop = async (target, name, frames) => {
      const dataTransfer = await page.evaluateHandle(([name, frames]) => window.wavFile(name, frames), [name, frames]);
      await target.dispatchEvent('dragover', { dataTransfer });
      await target.dispatchEvent('drop', { dataTransfer, clientX: 450, clientY: 310 });
      await page.waitForFunction(() => !window.__editor.getState().hasPendingEdits());
      const error = await page.evaluate(() => window.__editor.getState().lastError);
      assert.equal(error, null);
    };
    await drop(page.locator('.graph-canvas'), 'Glass bell.wav', 48000);
    const initial = await getSample();
    assert.match(initial.data.asset, /^sha256:/);
    await page.locator('.sample-display canvas').waitFor();
    await page.getByLabel('Playback mode').selectOption('loop');
    await page.getByLabel('Loop end frame').waitFor();
    const drag = async (marker, ratio) => {
      const handle = page.getByRole('slider', { name: marker + ' marker', exact: true }).locator('span');
      const box = await handle.boundingBox(), wave = await page.locator('.sample-display canvas').boundingBox();
      const x = box.x + box.width / 2, y = box.y + box.height / 2;
      await page.mouse.move(x, y); await page.mouse.down();
      await page.mouse.move(x + wave.width * ratio, y, { steps: 6 });
      await page.mouse.up();
      await page.waitForFunction(() => !window.__editor.getState().hasPendingEdits());
    };
    await drag('Start', .1);
    await drag('End', -.1);
    await drag('Loop start', .2);
    await drag('Loop end', -.2);
    const points = (await getSample()).data;
    for (const [k, n] of Object.entries({ startFrame: 4800, endFrame: 43200, loopStart: 14400, loopEnd: 33600 }))
      assert(Math.abs(points[k] - n) < 400, JSON.stringify(points));
    await page.evaluate(() => window.__editor.getState().undo());
    assert.equal((await getSample()).data.loopEnd, points.endFrame);
    await page.evaluate(() => window.__editor.getState().redo());
    await page.getByLabel('Loop start frame').fill('12000');
    await page.getByLabel('Loop start frame').press('Enter');
    await page.waitForFunction(() => !window.__editor.getState().hasPendingEdits());
    assert.equal((await getSample()).data.loopStart, 12000);
    if (process.env.SQRCTL_SAMPLER_SHOTS) await page.screenshot({ path: 'sampler-panel.png' });
    await page.getByText('Expand ↗', { exact: true }).click();
    await page.getByRole('button', { name: 'Zoom in', exact: true }).click();
    assert.equal(await page.getByLabel('Waveform scroll').getAttribute('max'), '24000');
    await page.locator('.sample-zoom').getByText('Fit', { exact: true }).click();
    await page.getByRole('button', { name: 'Audition', exact: true }).click();
    await page.waitForFunction(() => {
      const pcm = new Float32Array(2048);
      window.previewMeter?.getFloatTimeDomainData(pcm);
      return pcm.some(x => Math.abs(x) > .05);
    });
    assert.equal(await page.evaluate(() => window.previewSource.loopStart), .25);
    await page.waitForTimeout(1100);
    assert(await page.locator('.sample-playhead').isVisible());
    if (process.env.SQRCTL_SAMPLER_SHOTS) await page.screenshot({ path: 'sampler-editor.png' });
    await page.getByLabel('Loop end frame').fill('36000');
    await page.getByLabel('Loop end frame').press('Enter');
    await page.waitForFunction(() => window.previewSource.loopEnd === .75);
    await page.evaluate(() => window.__editor.getState().panic());
    await page.getByRole('button', { name: 'Audition', exact: true }).click();
    await page.getByRole('dialog', { name: 'Sample editor' }).getByText('Done').click();
    await page.waitForFunction(() => window.previewSource.context.state === 'closed');
    await page.getByRole('button', { name: 'Pitched', exact: true }).click();
    await page.waitForFunction(() => !window.__editor.getState().hasPendingEdits());
    assert.equal(await page.evaluate(() => window.__editor.getState().lastError), null);
    assert.notEqual((await getSample()).parent, 'root');
    const key = page.getByRole('button', { name: 'Play C4', exact: true });
    await key.hover();
    await page.mouse.down();
    await page.waitForFunction(() => window.__editor.getState().audioPeak > .005);
    await page.mouse.up();
    await page.evaluate(() => window.__editor.getState().undo());
    assert.equal((await getSample()).parent, 'root');
    await page.evaluate(id => window.__editor.getState().select(id), initial.id);
    await page.evaluate(id => window.__editor.getState().connectPorts(id, 'out', 'master', 'audio'), initial.id);
    await drop(page.locator('.sample-badge'), 'Bell 2.wav', 24000);
    assert.equal((await getSample()).id, initial.id);
    assert.equal((await getSample()).data.endFrame, 24000);
    assert.equal((await getSample()).data.startFrame, 0);
    assert.equal(await page.evaluate(id => window.__editor.getState().document.connections.filter(c => c.from === id).length, initial.id), 1);
    await page.evaluate(() => window.__editor.getState().undo());
    assert.equal((await getSample()).data.asset, initial.data.asset);
    await page.getByLabel('Choose sample WAV').setInputFiles({ name: 'bad.wav', mimeType: 'audio/wav', buffer: Buffer.from('invalid') });
    await page.waitForFunction(() => window.__editor.getState().lastError);
    assert.equal((await getSample()).data.asset, initial.data.asset);
    await page.evaluate(() => window.__editor.getState().flushRecovery());
    await page.reload();
    await require('./activate-audio.cjs')(page);
    assert.equal((await getSample()).data.loopStart, 12000);
    await page.evaluate(id => window.__editor.getState().select(id), initial.id);
    await page.locator('.sample-display canvas').waitFor();
    await require('./wave-checks.cjs')(page);
    await library.check(page, folder, native);
    assert.deepEqual(errors, []);
    console.log('Sampler import, marker drags, undo, loop audio, replacement and recovery passed', native ? 'on server' : 'in WASM');
  } catch (error) {
    if (page && process.env.SQRCTL_SAMPLER_SHOTS) await page.screenshot({ path: 'sample-failure.png' }).catch(() => {});
    if (page) console.error(await page.evaluate(() => { const s = window.__editor?.getState(); return [s?.lastError, s?.recoveryError, s?.audioPeak, s?.engineStatus?.activeRevision, document.activeElement?.className, document.querySelector('.piano [aria-pressed=true]')?.textContent]; }).catch(() => null), errors);
    throw error;
  } finally {
    await browser?.close();
    server.kill();
  }
})().catch(error => { console.error(error); process.exitCode = 1; });
