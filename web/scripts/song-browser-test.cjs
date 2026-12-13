// Load, audibly render each section in WASM, and round-trip a complete example.
// SQRCTL_BROWSER=<browser executable> node web/scripts/song-browser-test.cjs [slug]
const { spawn } = require('node:child_process');
const fs = require('node:fs');
const path = require('node:path');
const http = require('node:http');
const assert = require('node:assert/strict');
const { chromium } = require('playwright');
const root = path.resolve(__dirname, '../..'), slug = process.argv[2] || 'amber-hour', url = 'http://127.0.0.1:5249';
assert(/^[a-z0-9-]+$/.test(slug));
(async () => {
  let browser, log = '';
  const server = spawn(process.execPath, [path.join(root, 'web/node_modules/vite/bin/vite.js'), '--port', '5249', '--strictPort'], { cwd: path.join(root, 'web'), windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'] });
  server.stdout.on('data', d => log += d); server.stderr.on('data', d => log += d);
  try {
    let ready = false;
    for (let i = 0; i < 80; i++) {
      ready = await new Promise(resolve => http.get(url, r => { r.resume(); resolve(r.statusCode === 200); }).on('error', () => resolve(false)));
      if (ready) break; await new Promise(resolve => setTimeout(resolve, 200));
    }
    assert(ready, log);
    browser = await chromium.launch({ headless: true, executablePath: process.env.SQRCTL_BROWSER || undefined });
    const page = await browser.newPage({ viewport: { width: 1800, height: 1200 } }), errors = [];
    page.on('pageerror', e => errors.push(e.message));
    await require('./seed-local-patch.cjs')(page); await page.goto(url); await require('./activate-audio.cjs')(page);
    const song = JSON.parse(fs.readFileSync(path.join(root, `examples/${slug}.json`), 'utf8'));
    assert(await page.evaluate(json => window.__editor.getState().loadDocument(json), JSON.stringify(song)));
    const expected = { sequencer: song.nodes.filter(n => n.type === 'sequencer').length, automation: song.nodes.filter(n => n.type === 'automation').length };
    for (const [type, count] of Object.entries(expected)) assert.equal(await page.evaluate(type => window.__editor.getState().document.nodes.filter(n => n.type === type).length, type), count);
    await page.getByRole('button', { name: 'Arrange', exact: true }).click();
    // Transport commands are queued to the worklet. A lingering reverb tail
    // can still meter as audible while the playhead is stopped at the new beat.
    const cue = async beat => {
      await page.evaluate(() => window.__editor.getState().stop());
      await page.waitForFunction(() => window.__editor.getState().engineStatus?.playing === false);
      await page.evaluate(beat => window.__editor.getState().seek(beat), beat);
      await page.waitForFunction(beat => Math.abs(window.__editor.getState().engineStatus.beat - beat) < .001, beat);
    };
    for (const section of song.data.sections) {
      await cue(section.beat);
      await page.evaluate(() => window.__editor.getState().play());
      await page.waitForFunction(({ beat, length }) => {
        const { engineStatus: status, audioPeak } = window.__editor.getState();
        return status.playing && status.beat > beat + Math.min(.5, length / 4) &&
          status.beat < beat + length && audioPeak > .0001;
      }, section, { timeout: 15000 });
      assert.equal(await page.evaluate(() => window.__editor.getState().lastError), null, section.name);
    }
    await cue(0);
    await page.getByRole('button', { name: 'Fit track', exact: true }).click();
    await page.screenshot({ path: path.join(root, `build/${slug}-arrange.png`) });
    const saved = await page.evaluate(() => window.__editor.getState().saveDocument());
    assert(await page.evaluate(json => window.__editor.getState().loadDocument(json), saved));
    const restored = JSON.parse(await page.evaluate(() => window.__editor.getState().saveDocument()));
    assert.equal(restored.nodes.length, song.nodes.length);
    for (const n of song.nodes.filter(n => ['sequencer', 'automation'].includes(n.type))) {
      const copy = restored.nodes.find(copy => copy.id === n.id);
      assert.deepEqual(copy.data.patterns, n.data.patterns, n.name);
      assert.deepEqual(copy.data.clips, n.data.clips, n.name);
    }
    assert.deepEqual(errors, []);
    console.log(`${song.data.title}: ${expected.sequencer} MIDI / ${expected.automation} automation lanes; ${song.data.sections.length} sections audibly rendered in WASM; pattern/clip save-load passed.`);
  } finally { if (browser) await browser.close(); server.kill(); }
})().catch(error => { console.error(error); process.exitCode = 1; });
