const http = require('node:http');
const fs = require('node:fs/promises');
const path = require('node:path');
const { chromium } = require(process.env.SQRCTL_PLAYWRIGHT || 'playwright');
const root = path.resolve(__dirname, '..');
const types = { '.mjs': 'text/javascript', '.js': 'text/javascript', '.wasm': 'application/wasm', '.json': 'application/json', '.html': 'text/html' };
const server = http.createServer(async (request, response) => {
  try {
    const pathname = decodeURIComponent(new URL(request.url, 'http://localhost').pathname);
    if (pathname === '/favicon.ico') { response.writeHead(204); response.end(); return; }
    if (!/^\/(build\/wasm|hosts\/wasm|examples|tests)\//.test(pathname)) throw new Error('Unknown route');
    const file = path.resolve(root, `.${pathname}`);
    if (!file.startsWith(root + path.sep)) throw new Error('Invalid path');
    response.setHeader('Content-Type', types[path.extname(file)] || 'application/octet-stream');
    response.end(await fs.readFile(file));
  } catch { response.writeHead(404); response.end('Not found'); }
});
(async () => {
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  let browser;
  try {
    browser = await chromium.launch({ headless: true, executablePath: process.env.SQRCTL_BROWSER || undefined, args: ['--autoplay-policy=no-user-gesture-required'] });
    const page = await browser.newPage();
    page.on('pageerror', error => console.error('Browser:', error.message));
    page.on('console', message => console.log('Console:', message.text()));
    await page.goto(`http://127.0.0.1:${server.address().port}/tests/browser.html`);
    try { await page.waitForFunction(() => window.testResult?.status && window.testResult.status !== 'running', null, { timeout: 30000 }); }
    catch (error) { console.error('Last browser state:', await page.evaluate(() => ({ ...window.testResult, context: window.testContext?.state, time: window.testContext?.currentTime }))); throw error; }
    const result = await page.evaluate(() => window.testResult);
    console.log(JSON.stringify(result, null, 2));
    if (result.status !== 'passed') process.exitCode = 1;
  } finally { if (browser) await browser.close(); await new Promise(resolve => server.close(resolve)); }
})().catch(error => { console.error(error); process.exitCode = 1; server.close(); });
