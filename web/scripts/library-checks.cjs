const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

function fixture() {
  const parent = path.resolve(__dirname, '../../build');
  fs.mkdirSync(parent, { recursive: true });
  const dir = fs.mkdtempSync(path.join(parent, 'SamplePack-'));
  const pack = path.join(dir, 'Drums');
  fs.mkdirSync(pack);
  function wav(name, hz) {
    const n = 72000, data = Buffer.alloc(44 + n * 2);
    data.write('RIFF'); data.writeUInt32LE(data.length - 8, 4); data.write('WAVEfmt ', 8);
    data.writeUInt32LE(16, 16); data.writeUInt16LE(1, 20); data.writeUInt16LE(1, 22);
    data.writeUInt32LE(48000, 24); data.writeUInt32LE(96000, 28); data.writeUInt16LE(2, 32);
    data.writeUInt16LE(16, 34); data.write('data', 36); data.writeUInt32LE(n * 2, 40);
    for (let i = 0; i < n; i++) data.writeInt16LE(18000 * Math.exp(-(i % 12000) / 4500) * Math.sin(i * hz / 7640), 44 + i * 2);
    fs.writeFileSync(path.join(pack, name), data);
  }
  wav('Bright Snare 02.wav', 330);
  wav('Deep Kick Loop 120BPM Am.wav', 80);
  wav('Thin HiHat 01.WAV', 7400);
  wav('Z_duplicate.wav', 330);
  fs.writeFileSync(path.join(pack, 'invalid.wav'), 'not audio');
  fs.writeFileSync(path.join(pack, 'notes.txt'), 'ignored');
  return dir;
}

async function check(page, folder, native) {
  const editor = () => page.evaluate(() => {
    const s = window.__editor.getState();
    return { sampler: s.document.nodes.find(n => n.type === 'sample'), wave: s.document.nodes.find(n => n.type === 'sequencer.wave'),
      revision: s.document.revision, samples: s.engineStatus.sampleCount, error: s.lastError };
  });
  const before = await editor();
  const view = name => page.getByRole('button', { name, exact: true }).click();
  await view('Samples');
  const panel = page.getByRole('complementary', { name: 'Sample library' });
  const search = panel.getByLabel('Search samples');
  const audition = name => panel.getByRole('button', { name: 'Audition ' + name, exact: true });
  const kick = audition('Deep Kick Loop 120BPM Am');
  await page.waitForFunction(() => !document.querySelector('#sample-library header button').disabled);
  await panel.getByLabel('Scan WAV folder').setInputFiles(folder);
  await kick.waitFor();
  assert.equal(await panel.locator('.sound-result').count(), 3);
  assert.match(await panel.locator('.sample-count').innerText(), /1 skipped/);
  await search.fill('kick 120');
  assert.equal(await panel.locator('.sound-result').count(), 1);
  await kick.click();
  await page.waitForFunction(() => window.previewSource?.buffer?.length === 72000 && window.previewSource.context.state === 'running');
  assert.equal(await panel.getByLabel('Sample tags').inputValue(), 'Kick, Loop, 120 BPM, A min');
  await panel.getByRole('button', { name: /^Favorite Deep/ }).click();
  await panel.getByLabel('Sample tags').fill('Kick, Warm, 120 BPM');
  await panel.getByLabel('Sample tags').press('Enter');
  await search.fill('');
  await search.press('ArrowDown');
  await page.waitForFunction(() => document.querySelector('.sound-result[data-active=true] b')?.textContent.includes('HiHat'));
  await search.press('Escape');
  assert.equal((await editor()).revision, before.revision);
  assert.equal((await editor()).samples, before.samples);
  if (native) {
    await panel.getByText('Scan server', { exact: true }).click();
    await page.waitForFunction(() => document.querySelector('[aria-label="Sample collection"]').value === 'Server');
    assert.equal(await panel.locator('.sound-result').count(), 3);
    await kick.click();
    await page.waitForFunction(() => window.previewSource?.buffer?.getChannelData(0)[5] < .05 && window.previewSource.context.state === 'running');
    assert.equal(await panel.getByLabel('Sample tags').inputValue(), 'Kick, Warm, 120 BPM');
  }
  if (process.env.SQRCTL_SAMPLER_SHOTS) await page.screenshot({ path: 'sample-library.png' });
  await view('Patch');
  const badge = page.locator('.react-flow__node[data-id="' + before.sampler.id + '"] .sample-badge');
  await kick.dragTo(badge);
  await page.waitForFunction(id => window.__editor.getState().document.nodes.find(n => n.type === 'sample').data.asset !== id, before.sampler.data.asset);
  const loaded = await editor();
  assert.equal(loaded.sampler.data.endFrame, 72000);
  assert.equal(loaded.sampler.id, before.sampler.id);
  await view('Arrange');
  const lane = page.locator('.wave-lane .arrangement-track');
  await kick.dragTo(lane, { targetPosition: { x: 360, y: 29 } });
  await page.waitForFunction(count => window.__editor.getState().document.nodes.find(n => n.type === 'sequencer.wave').data.clips.length === count + 1,
    before.wave.data.clips.length);
  const arranged = await editor();
  assert.equal(arranged.wave.data.patterns.at(-1).asset, loaded.sampler.data.asset);
  assert.equal(arranged.wave.data.clips.at(-1).beat, 15);
  await view('Live');
  await kick.dragTo(page.locator('.wave-lane[data-row="5"]'));
  await page.waitForFunction(() => !!window.__editor.getState().document.nodes.find(n => n.type === 'sequencer.wave').data.slots[5]);
  assert.equal((await editor()).error, null);
  await page.evaluate(() => window.__editor.getState().undo());
  assert.deepEqual((await editor()).wave.data, arranged.wave.data);
  await page.evaluate(() => window.__editor.getState().flushRecovery());
  await page.reload();
  await require('./activate-audio.cjs')(page);
  await view('Samples');
  await panel.getByRole('button', { name: /Favorites/ }).click();
  await kick.waitFor();
  await kick.click();
  assert.equal(await panel.getByLabel('Sample tags').inputValue(), 'Kick, Warm, 120 BPM');
  await page.waitForFunction(() => window.previewSource?.buffer?.length === 72000);
  await view('Samples');
  await page.waitForFunction(() => window.previewSource.context.state === 'closed');
  console.log('Library scan, duplicates, metadata, audition, favorites, tags, native drag, undo and recovery passed');
}
module.exports = { fixture, check };
