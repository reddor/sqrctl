// Requires native audio hardware; the graph stays silent. The UDP receiver and
// server are local, and each process is closed before this test returns.
const { spawn } = require('node:child_process');
const { once } = require('node:events');
const path = require('node:path');
const assert = require('node:assert/strict');
const dgram = require('node:dgram');
const { chromium } = require('playwright');

(async () => {
  const root = path.resolve(__dirname, '../..');
  const executable = process.argv[2] || path.join(root, 'build/native', process.platform === 'win32' ? 'sqrctl_webserver.exe' : 'sqrctl_webserver');
  const webroot = process.argv[3] || path.join(root, 'web/dist');
  const receiver = dgram.createSocket('udp4');
  receiver.bind(0, '127.0.0.1');
  await once(receiver, 'listening');
  const packets = [];
  receiver.on('message', bytes => packets.push(Buffer.from(bytes)));
  let browser;
  try {
    browser = await chromium.launch({ headless: true, executablePath: process.env.SQRCTL_BROWSER || undefined });
    for (const live of [true, false]) {
      const server = spawn(executable, ['--port', '0', '--webroot', webroot, '--run-seconds', '90', ...(live ? ['--live'] : [])], {
        windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'],
      });
      let log = '', page;
      server.stderr.on('data', bytes => log += bytes);
      try {
        const endpoint = await new Promise((resolve, reject) => {
          const timer = setTimeout(() => reject(new Error(`Server startup timeout: ${log}`)), 15000);
          let output = '';
          server.on('error', reject);
          server.on('exit', code => { clearTimeout(timer); reject(new Error(`Server exited ${code}: ${log}`)); });
          server.stdout.on('data', bytes => {
            output += bytes;
            const match = output.match(/http:\/\/127\.0\.0\.1:\d+/);
            if (match) { clearTimeout(timer); resolve(match[0]); }
          });
        });
        page = await browser.newPage({ viewport: { width: 1440, height: 1000 } });
        const errors = [];
        page.on('pageerror', error => errors.push(error.message));
        await page.goto(endpoint);
        await require('./activate-audio.cjs')(page);
        await page.evaluate(async () => {
          await window.__editor.getState().createNode('osc.output', [0, -140]);
          const state = window.__editor.getState();
          if (state.lastError) throw new Error(state.lastError);
        });
        await page.getByRole('combobox', { name: 'OSC value arguments', exact: true }).selectOption('2');
        const firstValue = page.getByRole('spinbutton', { name: 'value value channel 1', exact: true });
        await firstValue.fill('0.25'); await firstValue.press('Enter');
        const secondValue = page.getByRole('spinbutton', { name: 'value value channel 2', exact: true });
        await secondValue.fill('0.75'); await secondValue.press('Enter');
        assert.equal(await page.evaluate(() => window.__editor.getState().nativeOscOutputAvailable), live);
        await page.getByRole('spinbutton', { name: 'OSC port', exact: true }).fill(String(receiver.address().port));
        await page.getByRole('textbox', { name: 'OSC address', exact: true }).fill('/browser/values');
        await page.getByRole('checkbox', { name: 'Enable OSC output', exact: true }).check();
        await page.getByRole('button', { name: 'Apply OSC settings', exact: true }).click();
        await page.waitForFunction(() => window.__editor.getState().document.nodes.find(node => node.type === 'osc.output')?.data.enabled);
        if (live) {
          for (let i = 0; i < 100 && !packets.length; ++i) await new Promise(resolve => setTimeout(resolve, 20));
          assert(packets.length > 0, 'Live native output did not send UDP');
          const packet = packets[0];
          assert.equal(packet.subarray(0, 15).toString(), '/browser/values');
          assert.equal(packet.subarray(16, 19).toString(), ',ff');
          assert.equal(packet.readFloatBE(20), .25);
          assert.equal(packet.readFloatBE(24), .75);
          await page.waitForFunction(async () => (await window.__editor.getState().readOscOutputStatus()).nodes[0].sent > 0);
          await page.getByRole('status').filter({ hasText: /Ready · [1-9][0-9]* packets sent/ }).waitFor();
          await page.getByRole('textbox', { name: 'OSC destination', exact: true }).scrollIntoViewIfNeeded();
          await page.screenshot({ path: path.join(path.dirname(executable), 'osc-output.png') });
          // Keep an unsaved draft when a second editor changes the node.
          await page.getByRole('textbox', { name: 'OSC address', exact: true }).fill('/draft');
          await page.evaluate(async () => {
            const state = window.__editor.getState();
            const node = state.document.nodes.find(node => node.type === 'osc.output');
            await state.setNodeData(node.id, { ...node.data, address: '/remote' });
          });
          assert.equal(await page.getByRole('textbox', { name: 'OSC address', exact: true }).inputValue(), '/draft');
          await page.getByRole('button', { name: 'Apply OSC settings', exact: true }).click();
          await page.getByRole('alert').filter({ hasText: 'Settings changed elsewhere' }).waitFor();
          await page.getByRole('button', { name: 'Reload settings', exact: true }).click();
          assert.equal(await page.getByRole('textbox', { name: 'OSC address', exact: true }).inputValue(), '/remote');
          await page.getByRole('checkbox', { name: 'Enable OSC output', exact: true }).uncheck();
          await page.getByRole('button', { name: 'Apply OSC settings', exact: true }).click();
          await page.waitForFunction(() => !window.__editor.getState().document.nodes.find(node => node.type === 'osc.output')?.data.enabled);
        } else {
          await page.getByRole('status').filter({ hasText: 'Native host required. Connect' }).waitFor();
          assert.equal((await page.evaluate(() => window.__editor.getState().readOscOutputStatus())).available, false);
        }
        await new Promise(resolve => setTimeout(resolve, 100));
        packets.length = 0;
        await new Promise(resolve => setTimeout(resolve, 200));
        assert.equal(packets.length, 0, 'Disabled or control-only output sent UDP');
        assert.deepEqual(errors, []);
      } finally {
        if (page) await page.close();
        if (server.exitCode === null) { const exited = once(server, 'exit'); server.kill(); await exited; }
      }
    }
    console.log('OSC editor settings, native UDP output, conflict handling and browser-only fallback passed');
  } finally {
    if (browser) await browser.close();
    receiver.close();
  }
})().catch(error => { console.error(error); process.exitCode = 1; });
