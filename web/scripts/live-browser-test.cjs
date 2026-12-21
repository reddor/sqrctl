const { spawn } = require('node:child_process');
const http = require('node:http');
const path = require('node:path');
const fs = require('node:fs/promises');
const assert = require('node:assert/strict');
const { chromium } = require('playwright');
const webRoot = path.resolve(__dirname, '..');
const url = process.env.SQRCTL_TEST_URL || 'http://127.0.0.1:5215';
(async () => {
  let server, browser, page, log = '';
  const artifacts = path.resolve(webRoot, process.env.SQRCTL_TEST_ARTIFACTS || '../build/live-browser');
  try {
    await fs.mkdir(artifacts, { recursive: true });
    if (!process.env.SQRCTL_TEST_URL) {
      server = spawn(process.execPath, [path.join(webRoot, 'node_modules/vite/bin/vite.js'), '--port', '5215', '--strictPort'], { cwd: webRoot, windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'] });
      server.stdout.on('data', data => { log += data; }); server.stderr.on('data', data => { log += data; });
    }
    for (let i = 0; i < 60; i++) {
      if (await new Promise(resolve => http.get(url, res => { res.resume(); resolve(res.statusCode === 200); }).on('error', () => resolve(false)))) break;
      await new Promise(resolve => setTimeout(resolve, 250));
    }
    browser = await chromium.launch({ headless: true, executablePath: process.env.SQRCTL_BROWSER || undefined, args: ['--autoplay-policy=no-user-gesture-required'] });
    const check = async (suite, hasTouch = false) => {
      page = await browser.newPage({ viewport: { width: 1600, height: 1000 }, hasTouch });
      const errors = []; page.on('pageerror', error => errors.push(error.message));
      await require('./seed-local-patch.cjs')(page);
      await page.goto(url); await require('./activate-audio.cjs')(page);
      await page.waitForFunction(() => window.__editor?.getState().connected);
      await page.evaluate(() => window.__editor.getState().setAudible(false));
      await suite(page, artifacts);
      assert.deepEqual(errors, []);
      await page.close();
    };
    await check(require('./live-selection-checks.cjs'), true);
    await check(require('./live-overhaul-checks.cjs'));
    console.log(`Live and preset replacement checks passed. Screenshots: ${artifacts}`);
  } catch (error) {
    if (page) { await page.screenshot({ path: path.join(artifacts, 'failure.png') }).catch(() => {}); console.error(await page.evaluate(() => ({ error: window.__editor?.getState().lastError, selected: window.__editor?.getState().selected })).catch(() => ({}))); }
    console.error(log); throw error;
  } finally { await browser?.close(); server?.kill(); }
})().catch(error => { console.error(error); process.exitCode = 1; });
