const { spawn } = require('node:child_process');
const http = require('node:http');
const path = require('node:path');
const fs = require('node:fs/promises');
const assert = require('node:assert/strict');
const { chromium } = require('playwright');
const root = path.resolve(__dirname, '../..'), port = 5227, url = `http://127.0.0.1:${port}`;
const metadata = (x, y) => ({ 'org.example.editor': { position: [x, y] } });
const node = (id, type, x, y) => ({ op: 'node.create', id, type, metadata: metadata(x, y) });
const snapshot = page => page.evaluate(() => {
  const doc = window.__editor.getState().document;
  return { nodes: doc.nodes.map(({ incarnation, ...n }) => n).sort((a, b) => a.id.localeCompare(b.id)),
    connections: [...doc.connections].sort((a, b) => a.id.localeCompare(b.id)) };
});

(async () => {
  let browser, page, log = '';
  const artifacts = await fs.mkdtemp(path.join(root, 'build/connection-insertion-browser-'));
  const server = spawn(process.execPath, [path.join(root, 'web/node_modules/vite/bin/vite.js'), '--port', String(port), '--strictPort'],
    { cwd: path.join(root, 'web'), windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'] });
  server.stdout.on('data', data => { log += data; }); server.stderr.on('data', data => { log += data; });
  try {
    let ready = false;
    for (let i = 0; i < 80; i++) {
      ready = await new Promise(resolve => http.get(url, res => { res.resume(); resolve(res.statusCode === 200); }).on('error', () => resolve(false)));
      if (ready) break;
      await new Promise(resolve => setTimeout(resolve, 250));
    }
    assert(ready, log);
    browser = await chromium.launch({ headless: true, executablePath: process.env.SQRCTL_BROWSER || undefined });
    page = await browser.newPage({ viewport: { width: 1600, height: 1000 } });
    const errors = []; page.on('pageerror', error => errors.push(error.message));
    await require('./seed-local-patch.cjs')(page);
    await page.goto(url);
    await require('./activate-audio.cjs')(page);
    assert(await page.evaluate(operations => window.__editor.getState().loadDocument(JSON.stringify({ operations })), [
      node('source', 'constant', 0, 0), node('target', 'gain', 1000, 0), node('branch', 'gain', 1000, 350),
      node('midi-source', 'midi.transpose', 0, 700), node('midi-target', 'midi.transpose', 1000, 700),
      { op: 'connect', id: 'wire', from: 'source', output: 'out', to: 'target', input: 'in' },
      { op: 'connect', id: 'branch-wire', from: 'source', output: 'out', to: 'branch', input: 'in' },
      { op: 'connect', id: 'midi-wire', from: 'midi-source', output: 'out', to: 'midi-target', input: 'in' },
      { op: 'node.metadata.set', id: 'mixer-sum', key: 'org.example.editor', value: { position: [0, 1100] } },
      { op: 'node.metadata.set', id: 'master', key: 'org.example.editor', value: { position: [1000, 1100] } },
    ]));
    await page.locator('[data-id="target"].react-flow__node').waitFor();
    await page.getByRole('button', { name: /fit view/i }).click();
    await page.waitForTimeout(350);
    const before = await snapshot(page);
    const paletteNode = type => page.locator(`.palette-item[title^="${type} —"]`);
    const marker = page.locator('[data-connection-center="wire"] circle');
    await marker.hover();
    await page.locator('.connection-wire.traced [data-connection-center="wire"]').waitFor();
    assert.equal(await page.locator('.handle.traced').count(), 2);
    await page.waitForFunction(() => Number(getComputedStyle(document.querySelector('.connection-wire.dimmed')).opacity) < .3);
    await page.mouse.move(0, 0);
    await page.locator('.connection-wire.dimmed').first().waitFor({ state: 'detached' });
    await page.locator('.react-flow__edge[data-id="branch-wire"]').focus();
    await page.locator('.connection-wire.traced [data-connection-center="branch-wire"]').waitFor();
    await page.locator('.graph-canvas').focus();

    const drop = async (source, edgeId = 'wire', compatible = true) => {
      await source.scrollIntoViewIfNeeded();
      const start = await source.boundingBox(), center = page.locator(`[data-connection-center="${edgeId}"] circle`);
      const end = await center.boundingBox();
      await page.mouse.move(start.x + start.width / 2, start.y + start.height / 2);
      await page.mouse.down();
      await page.mouse.move(start.x + start.width / 2 + 10, start.y + start.height / 2, { steps: 3 });
      await page.mouse.move(end.x + end.width / 2, end.y + end.height / 2, { steps: 20 });
      await page.mouse.move(end.x + end.width / 2, end.y + end.height / 2);
      await page.locator(`[data-connection-center="${edgeId}"].highlighted`).waitFor();
      const hint = await page.locator('.canvas-hint').textContent();
      assert.match(hint, compatible ? /Drop to insert into connection/ : /compatible input and output/);
      if (edgeId === 'nf-272') assert.match(hint, /swell · out → bend · a/);
      assert.equal(await page.locator('.wire-preview').count(), compatible ? 1 : 0);
      const preview = compatible && await page.locator('.wire-preview').evaluate(el => [parseFloat(el.style.left), parseFloat(el.style.top)]);
      await page.screenshot({ path: path.join(artifacts, `drop-${edgeId}.png`) });
      await page.mouse.up();
      return preview;
    };
    const inserted = async (edgeId, input, output) => {
      await page.waitForFunction(id => {
        const s = window.__editor.getState();
        return s.lastError || s.document.connections.some(e => e.id === id && e.from === s.selected);
      }, edgeId);
      const state = await page.evaluate(() => { const s = window.__editor.getState(); return { id: s.selected, error: s.lastError, edges: s.document.connections }; });
      assert.equal(state.error, null);
      const original = before.connections.find(e => e.id === edgeId);
      assert(state.edges.some(e => e.from === original.from && e.output === original.output && e.to === state.id && e.input === input));
      assert.deepEqual(state.edges.find(e => e.id === edgeId), { ...original, from: state.id, output });
      assert.deepEqual(state.edges.find(e => e.id === 'branch-wire'), before.connections.find(e => e.id === 'branch-wire'));
      assert.equal(await page.locator('.connection-drop-target.highlighted').count(), 0);
      return state.id;
    };
    await drop(paletteNode('gain'));
    await inserted('wire', 'in', 'out');
    const after = await snapshot(page);
    await page.evaluate(() => window.__editor.getState().undo());
    assert.deepEqual(await snapshot(page), before, 'One undo restores the entire original connection and removes the node');
    await page.evaluate(() => window.__editor.getState().redo());
    assert.deepEqual(await snapshot(page), after);
    await page.evaluate(() => window.__editor.getState().undo());

    await drop(paletteNode('multiply'));
    await inserted('wire', 'a', 'out');
    await page.evaluate(() => window.__editor.getState().undo());
    assert.deepEqual(await snapshot(page), before);

    await drop(paletteNode('midi.transpose'), 'midi-wire');
    await inserted('midi-wire', 'in', 'out');
    await page.evaluate(() => window.__editor.getState().undo());
    assert.deepEqual(await snapshot(page), before);

    for (const type of ['audio.output', 'midi.transpose']) {
      await page.evaluate(() => window.__editor.setState({ lastError: null }));
      await drop(paletteNode(type), 'wire', false);
      await page.waitForFunction(() => window.__editor.getState().lastError);
      assert.match(await page.evaluate(() => window.__editor.getState().lastError), /compatible input and output/);
      assert.deepEqual(await snapshot(page), before, 'An incompatible drop must leave the document intact');
    }

    await page.evaluate(() => window.__editor.setState({ lastError: null }));
    await page.getByRole('button', { name: 'Presets', exact: true }).click();
    await page.getByLabel('Search presets').fill('Level control');
    await drop(page.getByRole('button', { name: 'Level control', exact: true }));
    const presetId = await inserted('wire', 'in', 'out');
    assert((await snapshot(page)).nodes.some(n => n.parent === presetId), 'The preset includes its internal graph');
    const presetAfter = await snapshot(page);
    await page.screenshot({ path: path.join(artifacts, 'inserted-preset.png') });
    await page.evaluate(() => window.__editor.getState().undo());
    assert.deepEqual(await snapshot(page), before);
    await page.evaluate(() => window.__editor.getState().redo());
    assert.deepEqual(await snapshot(page), presetAfter);
    await require('./graph-layout-checks.cjs')({ page, drop, paletteNode, snapshot });
    await require('./auto-layout-checks.cjs')({ page, snapshot, artifacts });
    assert.deepEqual(errors, []);
    console.log('PASS actual node/preset dragging, center highlight, matching IDs, fallback ports, MIDI, incompatible drops, branch preservation, and atomic undo/redo');
    console.log(`Screenshots: ${artifacts}`);
  } catch (error) {
    console.error(log);
    if (page) { console.error(await page.evaluate(() => window.__editor?.getState().lastError)); await page.screenshot({ path: path.join(artifacts, 'failure.png') }); }
    throw error;
  } finally { if (browser) await browser.close(); server.kill(); }
})().catch(error => { console.error(error); process.exitCode = 1; });
