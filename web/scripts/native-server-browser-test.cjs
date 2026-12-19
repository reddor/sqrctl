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
    await first.addInitScript(() => {
      localStorage.setItem('sqrctl.recovery.v1:local', 'local patch must stay untouched');
    });
    const errors = [];
    first.on('pageerror', (error) => errors.push(error.message));
    await first.goto(endpoint);
    await require('./activate-audio.cjs')(first);
    await first.waitForFunction(() => window.__editor?.getState().connected);
    assert.equal(await first.evaluate(() => window.__editor.getState().transportKind), 'ws');
    assert.equal(await first.getByRole('button', { name: 'Connect to engine', exact: true }).count(), 1);
    assert.equal(await first.getByRole('button', { name: 'Mixer', exact: true }).getAttribute('aria-expanded'), 'false');
    assert.equal(await first.evaluate(() => window.__editor.getState().recoveryError), null);
    assert.equal(await first.evaluate(() => window.__editor.getState().autosavedAt), null);
    await first.evaluate(async () => {
      const state = window.__editor.getState();
      await state.createNode('constant', [100, 100]);
      await state.renameNode(window.__editor.getState().selected, 'Shared constant');
    });
    await first.evaluate(async () => {
      const get = () => window.__editor.getState();
      const check = () => { if (get().lastError) throw new Error(get().lastError); };
      const source = get().selected;
      await get().createNode('add', [400, 100]);
      const fixedTarget = get().selected;
      await get().createNode('gain', [600, 100]);
      const target = get().selected;
      const saved = JSON.parse(get().saveDocument());
      // Loading used to replace nextId with the old counter plus the node count.
      const occupied = `c-${BigInt(saved.nextId) + BigInt(saved.nodes.length - 1) + 4n}`;
      saved.connections.push({ id: occupied, from: source, output: 'out', to: fixedTarget, input: 'a' });
      saved.nextId = String(BigInt(saved.nextId) + 100n);
      await get().loadDocument(JSON.stringify(saved));
      check();
      const baselineConnections = JSON.stringify(get().document.connections);
      for (let i = 0; i < 64; ++i) {
        await get().connectPorts(source, 'out', target, 'in');
        check();
        const edge = get().document.connections.find((e) => e.to === target);
        if (!edge || edge.id === occupied) throw new Error('Missing or colliding connection ID');
        await get().reconnectEdge(edge.id, source, 'out', target, 'gain');
        check();
        await get().disconnectEdge(edge.id);
        check();
        if (i % 8 === 7) {
          await get().undo(); check();
          if (!get().document.connections.some((e) => e.id === edge.id && e.input === 'gain')) throw new Error('Undo lost wire');
          await get().redo(); check();
        }
        if (JSON.stringify(get().document.connections) !== baselineConnections) throw new Error('Wire state diverged');
      }
    });
    const second = await browser.newPage();
    second.on('pageerror', (error) => errors.push(error.message));
    await second.goto(endpoint);
    await require('./activate-audio.cjs')(second);
    await second.waitForFunction(() => window.__editor?.getState().document?.nodes.some((node) => node.name === 'Shared constant'));
    await first.evaluate(async () => {
      const state = window.__editor.getState();
      await state.createNode('midi.input', [150, 300]);
    });
    const keyboard = await first.evaluate(() => window.__editor.getState().selected);
    await first.evaluate(async (id) => { const s = window.__editor.getState(); await s.sendNote(id, 60, true); await s.sendNote(id, 60, false); }, keyboard);
    assert.equal(await first.evaluate(() => window.__editor.getState().lastError), null);
    await first.reload();
    await require('./activate-audio.cjs')(first);
    await first.waitForFunction((id) => window.__editor?.getState().connected && !window.__editor.getState().document.nodes.find((n) => n.id === id).data.owner, keyboard);
    await first.evaluate((id) => window.__editor.getState().select(id), keyboard);
    await first.evaluate(async (id) => { const s = window.__editor.getState(); await s.sendNote(id, 60, true); await s.sendNote(id, 60, false); }, keyboard);
    assert.equal(await first.evaluate(() => window.__editor.getState().lastError), null);
    await first.getByRole('button', { name: 'Presets', exact: true }).click();
    await first.getByRole('button', { name: 'Insert Level control', exact: true }).click();
    await second.waitForFunction(() => window.__editor.getState().document.nodes.some((n) => n.name === 'Level control'));
    await first.waitForFunction(() => { const s = window.__editor.getState(); return s.document.nodes.find(n => n.id === s.selected)?.name === 'Level control'; });
    await first.evaluate(async () => { await window.__editor.getState().createNode('automation', [400, 100]); });
    const lane = await first.evaluate(() => window.__editor.getState().selected);
    assert.equal(await first.evaluate(() => window.__editor.getState().lastError), null);
    assert.equal(await first.evaluate(id => window.__editor.getState().document.nodes.find(n => n.id === id)?.type, lane), 'automation');
    await first.evaluate((id) => window.__editor.getState().openPattern(id), lane);
    const editor = first.getByRole('region', { name: 'Automation editor', exact: true });
    await editor.getByRole('spinbutton', { name: 'Channel 1 value', exact: true }).fill('0.75');
    await first.waitForFunction(() => document.querySelector('[aria-label="Pattern sync status"]')?.textContent.includes('all changes synced'));
    await second.waitForFunction((id) => window.__editor.getState().document.nodes.find((n) => n.id === id)?.data.patterns[0].points[0].values[0] === .75, lane);
    await editor.getByRole('spinbutton', { name: 'Length (beats)', exact: true }).fill('0');
    await second.evaluate(async (id) => { const s = window.__editor.getState(); const n = s.document.nodes.find((n) => n.id === id); await s.setNodeData(id, { ...n.data, patterns: n.data.patterns.map((p, i) => i === 0 ? { ...p, loop: !p.loop } : p) }); }, lane);
    await editor.getByText(/Settings changed elsewhere/).waitFor();
    assert.match(await editor.getByLabel('Pattern sync status').textContent(), /Edits waiting/);
    await editor.getByRole('button', { name: 'Reload settings', exact: true }).click();
    assert.equal(await editor.getByRole('spinbutton', { name: 'Channel 1 value', exact: true }).inputValue(), '0.75');
    await editor.getByRole('button', { name: 'Close editor', exact: true }).click();
    const recording = await first.evaluate(async () => {
      const get = () => window.__editor.getState();
      await get().createNode('midi.input', [100, 600]); const keys = get().selected;
      await get().createNode('sequencer', [500, 600]); const sequence = get().selected;
      await get().connectPorts(keys, 'out', sequence, 'in');
      await get().recordPerformance(sequence);
      return { keys, sequence };
    });
    await first.waitForFunction(() => window.__editor.getState().engineStatus?.sequencing?.take?.state === 'recording');
    await first.evaluate(keys => window.__editor.getState().sendNote(keys, 65, true), recording.keys);
    await first.waitForTimeout(150);
    await first.evaluate(async keys => { await window.__editor.getState().sendNote(keys, 65, false); await window.__editor.getState().finishRecording(); }, recording.keys);
    await second.waitForFunction(id => window.__editor.getState().document.nodes.find(n => n.id === id)?.data.patterns.length === 1, recording.sequence);
    assert.equal(await second.evaluate(id => window.__editor.getState().document.nodes.find(n => n.id === id).data.patterns[0].notes[0].note, recording.sequence), 65);
    assert.equal(await second.evaluate(() => window.__editor.getState().engineStatus?.sequencing?.take), null);
    assert.equal(await first.evaluate(() => window.__editor.getState().lastError), null);
    assert.deepEqual(errors, []);
    await first.evaluate(() => window.__editor.getState().flushRecovery());
    assert.equal(await first.evaluate(() => localStorage.getItem('sqrctl.recovery.v1:local')), 'local patch must stay untouched');
    await first.screenshot({ path: path.join(process.env.SQRCTL_SCREENSHOT_DIR || path.join(root, 'build'), 'native-server-browser.png') });
    console.log('Native server browser: production assets, 64 loaded-patch connection cycles with undo/redo, two editors, MIDI reload, preset insertion, concurrent pattern drafts, and local MIDI recording replicated as a shared pattern passed.');
  } finally {
    if (browser) await browser.close();
    if (server.exitCode === null) { server.kill(); await once(server, 'exit'); }
  }
})().catch((error) => { console.error(error); process.exitCode = 1; });
