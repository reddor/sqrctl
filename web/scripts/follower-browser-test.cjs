// Two real AudioWorklets follow one control-only native server.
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
  server.stderr.on('data', chunk => { log += chunk; });
  try {
    const endpoint = await new Promise((resolve, reject) => {
      const timer = setTimeout(() => reject(new Error(log || 'Server startup timeout')), 10000);
      let output = '';
      server.on('error', reject);
      server.stdout.on('data', chunk => {
        output += chunk;
        const match = output.match(/http:\/\/127\.0\.0\.1:\d+/);
        if (match) { clearTimeout(timer); resolve(match[0]); }
      });
    });
    browser = await chromium.launch({ headless: true, executablePath: process.env.SQRCTL_BROWSER || undefined,
      args: ['--autoplay-policy=no-user-gesture-required'] });
    const first = await browser.newPage(), second = await browser.newPage(), errors = [];
    for (const page of [first, second]) {
      page.on('pageerror', error => errors.push(error.message));
      await page.addInitScript(() => {
        window.__upstream = [];
        const send = WebSocket.prototype.send;
        WebSocket.prototype.send = function (data) { window.__upstream.push(JSON.parse(data)); return send.call(this, data); };
      });
      await page.goto(endpoint);
      await require('./activate-audio.cjs')(page);
      await page.waitForFunction(() => window.__editor?.getState().connected);
      assert.equal(await page.evaluate(() => window.__editor.getState().localAudio), true);
      assert.equal(await page.locator('.palette-item').filter({ hasText: /^master$/ }).count(), 0);
    }
    assert.deepEqual(await first.evaluate(() => window.__editor.getState().document.nodes.map(n => n.id).sort()), ['master', 'mixer-sum', 'root']);
    const ids = await first.evaluate(async () => {
      const s = window.__editor.getState(); await s.addStarterInstrument();
      const nodes = window.__editor.getState().document.nodes;
      const sequence = nodes.find(n => n.type === 'sequencer');
      if (sequence.data.patterns.length || sequence.data.clips.length) throw Error('Expected an empty starter lane');
      await s.setNodeData(sequence.id, {
        patterns: [{ id: 'pulse', name: 'Pulse', length: 1, notes: [{ beat: 0, duration: .75, note: 60, velocity: 100, channel: 0 }] }],
        slots: ['pulse'], clips: [{ id: 'clip', pattern: 'pulse', beat: 0, length: 16, loop: true }],
      });
      return { keys: nodes.find(n => n.type === 'midi.input').id, sequence: sequence.id };
    });
    await second.waitForFunction(id => window.__editor.getState().document.nodes.some(n => n.id === id), ids.sequence);
    await second.evaluate(() => window.__editor.getState().setAudible(false));
    await first.evaluate(() => window.__editor.getState().play());
    await first.waitForFunction(() => window.__editor.getState().audioPeak > .001);
    // Audition on a running follower. The other editor must see neither an
    // edit nor an attempted transaction, even if it changes the patch itself.
    const shared = await second.evaluate(() => window.__editor.getState().saveDocument());
    await first.getByRole('button', { name: 'Arrange', exact: true }).click();
    await first.getByRole('button', { name: 'Select lane Instrument 1' }).click();
    const firstEdit = await first.evaluate(() => window.__upstream.length);
    await first.getByRole('button', { name: 'Next preset' }).click();
    await first.locator('.chain-audition .primary:enabled').waitFor();
    await first.waitForFunction(() => window.__editor.getState().playing && window.__editor.getState().audioPeak > .001);
    assert.equal(await first.evaluate(() => window.__editor.getState().saveDocument()), shared);
    assert.equal(await second.evaluate(() => window.__editor.getState().saveDocument()), shared);
    assert(!await first.evaluate(i => window.__upstream.slice(i).some(r =>
      ['transaction', 'document.load'].includes(r.params?.request?.method ?? r.method)), firstEdit));
    await second.evaluate(() => window.__editor.getState().setTempo(132));
    await first.locator('.chain-audition').waitFor({ state: 'detached' });
    // The audio thread smooths parameter changes over successive samples.
    await first.waitForFunction(() => Math.abs(window.__editor.getState().engineStatus?.tempo - 132) < .01);
    assert.equal(await first.evaluate(() => window.__editor.getState().document.nodes.find(n => n.id === 'master').parameters.bpm[0]), 132);
    await first.getByRole('button', { name: 'Patch', exact: true }).click();
    assert.equal(await second.evaluate(() => window.__editor.getState().playing), false);
    await second.evaluate(() => window.__editor.getState().refreshStatus());
    assert.equal(await second.evaluate(() => window.__editor.getState().audioPeak), 0);
    await first.evaluate(async () => { const s = window.__editor.getState(); await s.stop(); await s.setTempo(147); });
    await second.waitForFunction(() => window.__editor.getState().document.nodes.find(n => n.id === 'master').parameters.bpm?.[0] === 147);
    await second.evaluate(() => window.__editor.getState().setTempo(99));
    await first.waitForFunction(() => window.__editor.getState().document.nodes.find(n => n.id === 'master').parameters.bpm?.[0] === 99);
    await first.evaluate(async ({ keys, sequence }) => {
      const s = window.__editor.getState();
      await s.setNodeData(sequence, { patterns: [], slots: [], clips: [] });
      await s.sendNote(keys, 69, true);
    }, ids);
    await first.waitForFunction(() => window.__editor.getState().audioPeak > .001);
    await second.evaluate(() => window.__editor.getState().refreshStatus());
    assert.equal(await second.evaluate(() => window.__editor.getState().audioPeak), 0);
    await first.evaluate(async ({ keys }) => { const s = window.__editor.getState(); await s.sendNote(keys, 69, false); await s.panic(); }, ids);
    for (const page of [first, second]) {
      const sent = await page.evaluate(() => window.__upstream);
      assert(!sent.some(r => ['transport', 'midi.send', 'midi.note', 'parameter.schedule', 'monitor.read'].includes(r.method) ||
        ['transport', 'midi.send', 'midi.note', 'parameter.schedule'].includes(r.params?.request?.method)), 'Local performance leaked to the server');
    }
    await first.evaluate(async () => {
      const s = window.__editor.getState(); await s.deleteNode('master'); await s.createNode('constant', [80, 500]);
      const id = window.__editor.getState().selected; await s.setParameter(id, 'value', [125]); await s.connectPorts(id, 'out', 'master', 'bpm');
    });
    assert.equal(await first.getByRole('spinbutton', { name: 'Tempo' }).isDisabled(), true);
    await first.reload();
    await require('./activate-audio.cjs')(first);
    await first.waitForFunction(() => window.__editor?.getState().connected && window.__editor.getState().localAudio);
    assert.equal(await first.evaluate(() => window.__editor.getState().playing), false);
    assert.equal(await first.evaluate(() => window.__editor.getState().document.nodes.filter(n => n.type === 'master').length), 1);
    assert.equal(await first.evaluate(() => window.__editor.getState().lastError), null);
    assert.equal(await second.evaluate(() => window.__editor.getState().lastError), null);
    assert.deepEqual(errors, []);
    await first.screenshot({ path: path.join(root, 'build/follower-browser.png') });
    console.log('Follower browser: two local renderers, shared edits/BPM, isolated playback/MIDI, protected master, wired BPM, and reload passed.');
  } finally {
    if (browser) await browser.close();
    if (server.exitCode === null) { server.kill(); await once(server, 'exit'); }
  }
})().catch(error => { console.error(error); process.exitCode = 1; });
