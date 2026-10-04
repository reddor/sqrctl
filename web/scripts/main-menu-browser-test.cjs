// Main menu against the real WASM editor; hosted APIs are deliberately external
// fixtures so this suite does not add a storage backend to the core repository.
const { spawn } = require('node:child_process');
const http = require('node:http');
const path = require('node:path');
const fs = require('node:fs/promises');
const assert = require('node:assert/strict');
const { chromium } = require('playwright');
const webRoot = path.resolve(__dirname, '..');
const url = process.env.SQRCTL_TEST_URL || 'http://127.0.0.1:5218';

(async () => {
  let server, browser, log = '';
  if (!process.env.SQRCTL_TEST_URL) {
    server = spawn(process.execPath, ['--input-type=module', '-e', 'import {createServer} from "vite"; const s=await createServer({configLoader:"runner",cacheDir:"../build/menu-vite-cache",server:{port:5218,strictPort:true,host:"127.0.0.1"}}); await s.listen();'], { cwd: webRoot, windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'] });
    server.stdout.on('data', data => { log += data; }); server.stderr.on('data', data => { log += data; });
  }
  const checks = [], errors = [];
  try {
    for (let i = 0; i < 60; i++) {
      if (await new Promise(resolve => http.get(url, res => { res.resume(); resolve(res.statusCode === 200); }).on('error', () => resolve(false)))) break;
      await new Promise(resolve => setTimeout(resolve, 250));
    }
    browser = await chromium.launch({ executablePath: process.env.SQRCTL_BROWSER || undefined });
    const page = await browser.newPage({ viewport: { width: 1440, height: 960 } });
    page.on('pageerror', error => errors.push(error.message));
    await require('./seed-local-patch.cjs')(page);
    let config = {};
    await page.route('**/sqrctl.config.json', route => route.fulfill({ json: config }));
    await page.goto(url);
    await require('./activate-audio.cjs')(page);
    const trigger = page.getByRole('button', { name: 'SQRCTL main menu', exact: true });
    const menu = page.getByRole('menu', { name: 'SQRCTL', exact: true });
    await trigger.click();
    assert.deepEqual(await menu.getByRole('menuitem').allTextContents(), ['New project…', 'Open file…', 'Download project…', 'About SQRCTL']);
    assert((await trigger.boundingBox()).x < (await page.getByRole('button', { name: 'Mixer', exact: true }).boundingBox()).x);
    await page.keyboard.press('End'); await page.keyboard.press('Enter');
    await page.getByRole('dialog', { name: 'About SQRCTL' }).waitFor();
    await page.keyboard.press('Escape');
    await page.getByRole('dialog', { name: 'About SQRCTL' }).waitFor({ state: 'detached' });
    assert.equal(await trigger.evaluate(el => el === document.activeElement), true);
    await trigger.press('ArrowDown');
    assert.equal(await page.evaluate(() => document.activeElement.textContent), 'New project…');
    await page.keyboard.press('Tab');
    assert.equal(await menu.count(), 0);
    assert.equal(await page.getByRole('button', { name: 'Mixer', exact: true }).evaluate(el => el === document.activeElement), true);
    checks.push('leftmost menu, default visibility, keyboard navigation, dialog focus restoration and Tab dismissal');

    await page.evaluate(() => window.__editor.getState().renameNode('master', 'Round trip master'));
    const expected = await page.evaluate(() => window.__editor.getState().document);
    await trigger.click();
    const downloading = page.waitForEvent('download');
    await menu.getByRole('menuitem', { name: 'Download project…', exact: true }).click();
    const download = await downloading;
    assert.deepEqual(JSON.parse(await fs.readFile(await download.path(), 'utf8')), expected);
    assert.equal(await page.evaluate(() => window.__editor.getState().dirty), false);
    await trigger.click(); page.once('dialog', dialog => dialog.dismiss());
    await menu.getByRole('menuitem', { name: 'New project…', exact: true }).click();
    assert.deepEqual(await page.evaluate(() => window.__editor.getState().document), expected);
    await trigger.click(); page.once('dialog', dialog => dialog.accept());
    await menu.getByRole('menuitem', { name: 'New project…', exact: true }).click();
    await page.waitForFunction(() => window.__editor.getState().document.nodes.find(n => n.id === 'master').name === 'Master');
    assert.deepEqual((await page.evaluate(() => window.__editor.getState().document.nodes.map(n => n.id))).sort(), ['master', 'mixer-sum', 'root']);
    await trigger.click();
    const choosing = page.waitForEvent('filechooser');
    await menu.getByRole('menuitem', { name: 'Open file…', exact: true }).click();
    page.once('dialog', dialog => dialog.accept());
    await (await choosing).setFiles({ name: 'round-trip.json', mimeType: 'application/json', buffer: Buffer.from(JSON.stringify(expected)) });
    await page.waitForFunction(() => window.__editor.getState().document.nodes.find(n => n.id === 'master').name === 'Round trip master');
    assert.equal(await page.evaluate(() => window.__editor.getState().lastError), null);
    checks.push('portable download/import and confirmed/cancelled new project with permanent mixer/master intact');

    config = { menu: { newProject: false, connect: true }, services: { snapshots: '/api/v1/snapshots', projects: '/api/v1/projects' }, links: { home: '/', source: '/source', projects: '/projects', collaboration: '/sessions' } };
    await page.reload(); await require('./activate-audio.cjs')(page);
    const requests = []; let fail = true, release;
    await page.route('**/api/v1/*', async route => {
      requests.push(route.request().postDataJSON());
      if (fail) return route.fulfill({ status: 401, json: {} });
      await new Promise(resolve => { release = resolve; });
      await route.fulfill({ status: 201, json: { id: 'abc123', url: '/s/abc123' } });
    });
    await trigger.click();
    assert.equal(await menu.getByRole('menuitem', { name: 'New project…', exact: true }).count(), 0);
    await fs.mkdir(path.resolve(webRoot, '../build'), { recursive: true });
    await page.screenshot({ path: path.resolve(webRoot, '../build/main-menu-desktop.png') });
    await menu.getByRole('menuitem', { name: 'Share snapshot…', exact: true }).click();
    const dialog = page.getByRole('dialog', { name: 'Share snapshot', exact: true });
    assert.equal(requests.length, 0);
    await dialog.getByRole('button', { name: 'Create link', exact: true }).click();
    await dialog.getByRole('alert').waitFor();
    assert.match(await dialog.getByRole('alert').textContent(), /Sign in/);
    fail = false;
    await dialog.getByRole('button', { name: 'Create link', exact: true }).click();
    await dialog.getByRole('button', { name: 'Saving…', exact: true }).waitFor();
    await page.evaluate(() => window.__editor.getState().renameNode('master', 'Edited during upload'));
    assert(release); release();
    await dialog.getByRole('button', { name: 'Done', exact: true }).waitFor();
    assert.equal(await dialog.getByRole('textbox').inputValue(), `${url}/s/abc123`);
    assert.equal(requests[1].v, 1);
    assert.equal(requests[1].document.nodes.find(n => n.id === 'master').name, 'Round trip master');
    assert.equal(await page.evaluate(() => window.__editor.getState().dirty), true);
    await dialog.getByRole('button', { name: 'Done', exact: true }).click();
    checks.push('configured services, explicit upload, actionable failure, service-owned share URL and edits during upload remain dirty');

    // Cloud saves have distinct copy semantics and use the other configured endpoint.
    await page.unroute('**/api/v1/*');
    let cloudRequest;
    await page.route('**/api/v1/projects', route => { cloudRequest = route.request().postDataJSON(); return route.fulfill({ status: 201, json: { id: 'project-1', url: '/projects/project-1' } }); });
    await trigger.click(); await menu.getByRole('menuitem', { name: 'Save a cloud copy…', exact: true }).click();
    const cloud = page.getByRole('dialog', { name: 'Save a cloud copy', exact: true });
    await cloud.getByRole('button', { name: 'Save copy', exact: true }).click();
    await cloud.getByRole('button', { name: 'Done', exact: true }).waitFor();
    assert.equal(cloudRequest.document.nodes.find(n => n.id === 'master').name, 'Edited during upload');
    await cloud.getByRole('button', { name: 'Done', exact: true }).click();
    await trigger.click(); await menu.getByRole('menuitem', { name: 'Connect to engine…', exact: true }).click();
    const connect = page.getByRole('dialog', { name: 'Connect to engine', exact: true });
    await connect.getByRole('combobox').selectOption('ws');
    assert.equal(await connect.locator('input[type="url"]').count(), 1);
    await connect.getByRole('button', { name: 'Cancel', exact: true }).click();
    await page.evaluate(() => window.__editor.setState({ recordArmed: true }));
    await trigger.click();
    assert.equal(await menu.getByRole('menuitem', { name: 'Open file…', exact: true }).isDisabled(), true);
    assert.equal(await menu.getByRole('menuitem', { name: 'Share snapshot…', exact: true }).isDisabled(), true);
    await page.keyboard.press('Escape');
    await page.evaluate(() => window.__editor.setState({ recordArmed: false }));
    await page.setViewportSize({ width: 390, height: 844 });
    await trigger.click();
    const box = await menu.boundingBox(); assert(box.x >= 0 && box.x + box.width <= 390);
    await page.screenshot({ path: path.resolve(webRoot, '../build/main-menu-mobile.png') });
    await page.getByRole('button', { name: 'Mixer', exact: true }).click();
    assert.equal(await menu.count(), 0);
    checks.push('cloud copy endpoint, opt-in connection chooser, recording guards, mobile menu and outside-click dismissal');
    assert.deepEqual(errors, []);
    console.log(JSON.stringify({ checks, errors }, null, 2));
  } finally { if (browser) await browser.close(); if (server) server.kill(); }
})().catch(error => { console.error(error); process.exitCode = 1; });
