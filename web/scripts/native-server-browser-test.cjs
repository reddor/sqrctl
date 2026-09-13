// Production editor served by the actual C++ HTTP/WebSocket executable.
const { spawn } = require('node:child_process');
const { once } = require('node:events');
const path = require('node:path');
const assert = require('node:assert/strict');
const { chromium } = require('playwright');

(async () => {
  const root = path.resolve(__dirname, '../..');
  const executable = process.argv[2] || path.join(root, 'build/native', process.platform === 'win32' ? 'sqrctl_webserver.exe' : 'sqrctl_webserver');
  const webroot = process.argv[3] || path.join(root, 'build/native/web');
  const server = spawn(executable, ['--port', '0', '--webroot', webroot], { windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'] });
  let log = '', browser;
  server.stderr.on('data', (chunk) => { log += chunk; });
  try {
    const endpoint = await new Promise((resolve, reject) => {
      const timer = setTimeout(() => reject(new Error(`Server startup timeout: ${log}`)), 10000);
      let output = '';
      server.on('error', reject);
      server.on('exit', (code) => { clearTimeout(timer); reject(new Error(`Server exited ${code}: ${log}`)); });
      server.stdout.on('data', (chunk) => {
        output += chunk;
        const match = output.match(/http:\/\/127\.0\.0\.1:\d+/);
        if (match) { clearTimeout(timer); resolve(match[0]); }
      });
    });
    browser = await chromium.launch({ headless: true, executablePath: process.env.SQRCTL_BROWSER || undefined });
    const first = await browser.newPage();
    const errors = [];
    first.on('pageerror', (error) => errors.push(error.message));
    await first.goto(endpoint);
    await first.waitForFunction(() => window.__editor?.getState().connected);
    assert.equal(await first.evaluate(() => window.__editor.getState().transportKind), 'ws');
    await first.evaluate(async () => {
      const state = window.__editor.getState();
      await state.createNode('constant', [100, 100]);
      await state.renameNode(window.__editor.getState().selected, 'Shared constant');
    });
    const second = await browser.newPage();
    second.on('pageerror', (error) => errors.push(error.message));
    await second.goto(endpoint);
    await second.waitForFunction(() => window.__editor?.getState().document?.nodes.some((node) => node.name === 'Shared constant'));
    await first.evaluate(async () => {
      const state = window.__editor.getState();
      await state.createNode('midi.input', [150, 300]);
    });
    const keyboard = await first.evaluate(() => window.__editor.getState().selected);
    await first.getByRole('button', { name: 'Enable keyboard', exact: true }).click();
    await first.waitForFunction((id) => window.__editor.getState().keyboardNode === id, keyboard);
    await first.reload();
    await first.waitForFunction((id) => window.__editor?.getState().connected && !window.__editor.getState().document.nodes.find((n) => n.id === id).data.owner, keyboard);
    await first.evaluate((id) => window.__editor.getState().select(id), keyboard);
    await first.getByRole('button', { name: 'Enable keyboard', exact: true }).click();
    await first.waitForFunction((id) => window.__editor.getState().keyboardNode === id, keyboard);
    await first.getByRole('button', { name: 'Presets', exact: true }).click();
    await first.getByRole('button', { name: 'Insert Level control', exact: true }).click();
    await second.waitForFunction(() => window.__editor.getState().document.nodes.some((n) => n.name === 'Level control'));
    assert.equal(await first.evaluate(() => window.__editor.getState().lastError), null);
    assert.deepEqual(errors, []);
    await first.screenshot({ path: path.join(root, 'build/native-server-browser.png') });
    console.log('Native server browser: production assets, automatic connection, two editors, MIDI reload, and preset insertion passed.');
  } finally {
    if (browser) await browser.close();
    if (server.exitCode === null) { server.kill(); await once(server, 'exit'); }
  }
})().catch((error) => { console.error(error); process.exitCode = 1; });
