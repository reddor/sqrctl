// Integration test: starts the Vite dev server (which serves the app and the
// compiled engine under /engine/*), drives it with a real Chromium, and
// exercises the full local-engine path — connect, load a document, render,
// add a node, play, and read back the engine's audio meter.
const { spawn } = require('node:child_process');
const http = require('node:http');
const path = require('node:path');
const { chromium } = require('playwright');

const webRoot = path.resolve(__dirname, '..');
const PORT = 5199;

const isReady = () =>
  new Promise((resolve) => {
    const req = http.get(`http://127.0.0.1:${PORT}/`, (res) => {
      res.resume();
      resolve(res.statusCode === 200);
    });
    req.on('error', () => resolve(false));
  });

(async () => {
  const vite = spawn('npx', ['vite', '--port', String(PORT), '--strictPort'], {
    cwd: webRoot,
    stdio: ['ignore', 'pipe', 'pipe'],
    env: process.env,
  });
  let viteLog = '';
  vite.stdout?.on('data', (d) => (viteLog += d));
  vite.stderr?.on('data', (d) => (viteLog += d));

  const waitForReady = () =>
    new Promise((resolve) => {
      const check = (attempts = 0) => {
        isReady().then((ok) => {
          if (ok) return resolve();
          if (attempts >= 120) return resolve();
          setTimeout(() => check(attempts + 1), 500);
        });
      };
      check();
    });

  await waitForReady();
  if (!(await isReady())) {
    console.error('Vite did not start:\n' + viteLog);
    process.exit(1);
  }

  let browser;
  const result = { status: 'running' };
  try {
    browser = await chromium.launch({
      headless: true,
      executablePath: process.env.SQRCTL_BROWSER || undefined,
      args: ['--autoplay-policy=no-user-gesture-required', '--no-sandbox'],
    });
    const page = await browser.newPage();
    const errors = [];
    page.on('pageerror', (e) => errors.push(e.message));
    page.on('console', (m) => {
      if (m.type() === 'error') errors.push(m.text());
    });

    await page.goto(`http://127.0.0.1:${PORT}/`, { waitUntil: 'load' });

    // Wait for the app to connect to the local engine and load a document.
    await page
      .waitForFunction(
        () => window.__editor?.getState() && window.__editor.getState().document,
        null,
        { timeout: 40000 },
      )
      .catch(() => {});

    const state = await page.evaluate(() => window.__editor.getState());
    result.connected = state.connected;
    result.nodeCount = state.document?.nodes.length ?? 0;
    result.error = state.lastError ?? null;

    // The React Flow canvas should have rendered at least one node.
    const renderedNodes = await page.locator('.react-flow__node').count();
    result.renderedNodes = renderedNodes;

    // Add an oscillator from the palette and confirm it appears in the document.
    await page
      .getByTitle(/oscillator/)
      .first()
      .click()
      .catch(() => {});
    await page.waitForTimeout(800);
    const afterAdd = await page.evaluate(() => window.__editor.getState());
    result.afterAddNodes = afterAdd.document?.nodes.length ?? 0;

    // Start playback (muted) and read the engine's audio meter.
    try {
      await page.evaluate(() => window.__editor.getState().play());
      await page.waitForTimeout(600);
      const stats = await page.evaluate(async () => {
        const t = window.__editor.getState().transportKind
          ? window.__editor.getState()
          : null;
        return t ? t.engineStatus : null;
      });
      result.engineStatus = stats;
    } catch (e) {
      result.playError = String(e);
    }

    result.consoleErrors = errors.filter((e) => !/favicon/i.test(e)).slice(0, 6);
    result.status =
      result.connected && result.nodeCount > 0 && result.renderedNodes > 0 && result.afterAddNodes > result.nodeCount
        ? 'passed'
        : 'failed';
  } catch (error) {
    result.status = 'failed';
    result.error = String(error);
  } finally {
    if (browser) await browser.close();
    vite.kill();
  }
  console.log(JSON.stringify(result, null, 2));
  if (result.status !== 'passed') {
    console.error('\n--- vite log ---\n' + viteLog.slice(-1500));
    process.exitCode = 1;
  }
})().catch((e) => {
  console.error(e);
  process.exit(1);
});
