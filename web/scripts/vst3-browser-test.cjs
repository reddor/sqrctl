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
  let browser, log = '';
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
    const page = await browser.newPage(); const errors = [];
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
    const saved = await page.evaluate(() => window.__editor.getState().saveDocument());
    assert.equal(JSON.parse(saved).nodes.find(n => n.type === 'vst3').parameters.p7[0], .25);
    await page.reload(); await require('./activate-audio.cjs')(page);
    await page.waitForFunction(() => window.__editor?.getState().connected);
    assert.equal(await page.evaluate(() => window.__editor.getState().document.nodes.find(n => n.type === 'vst3').parameters.p7[0]), .25);
    assert.deepEqual(errors, []);
    assert.equal(await page.evaluate(() => window.__editor.getState().lastError), null);
    console.log('VST3 browser discovery, loading, named parameter editing, save and reconnect passed.');
  } finally {
    if (browser) await browser.close();
    if (server.exitCode === null) server.kill();
  }
})().catch(error => { console.error(error); process.exitCode = 1; });
