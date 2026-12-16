const assert = require('node:assert/strict');
const path = require('node:path');

module.exports = async (page, webRoot) => {
  await page.evaluate(async () => {
    await window.__editor.getState().loadDocument(JSON.stringify({ operations: [
      { op: 'node.create', id: 'curve-test', type: 'oscillator', parameters: { frequency: [440, 880], amplitude: [.2] } },
    ] }));
    window.__editor.getState().select('curve-test');
  });
  await page.getByRole('button', { name: /fit view/i }).click();
  const properties = page.locator('.properties');
  const card = properties.locator('.parameter-card').filter({ has: page.getByRole('heading', { name: 'frequency', exact: true }) });
  await card.getByText('Slider range', { exact: true }).click();
  assert.equal(await card.getByLabel('frequency slider scale').inputValue(), 'logarithmic');
  await card.getByLabel('frequency minimum').fill('20');
  await card.getByRole('button', { name: 'Apply range' }).click();
  await page.waitForFunction(() => window.__editor.getState().document.nodes.find(n => n.id === 'curve-test').metadata['org.example.editor']?.sliders?.frequency?.min === 20);
  const slider = card.getByRole('slider', { name: 'frequency channel 1', exact: true });
  await slider.press('Control+Home');
  await page.waitForFunction(() => window.__editor.getState().document.nodes.find(n => n.id === 'curve-test').parameters.frequency[0] === 20);
  for (let i = 1; i <= 5; i++) {
    await slider.press('Control+PageUp');
    await page.waitForFunction(expected => Math.abs(window.__editor.getState().document.nodes.find(n => n.id === 'curve-test').parameters.frequency[0] - expected) < .001, 20 * Math.pow(1000, i / 10));
  }
  assert.equal(await page.evaluate(() => window.__editor.getState().document.nodes.find(n => n.id === 'curve-test').parameters.frequency[1]), 880);
  assert.ok(Math.abs(Number(await slider.inputValue()) - .5) < .00001);
  assert.match(await slider.getAttribute('aria-valuetext'), /632/);
  const volume = properties.getByRole('slider', { name: 'amplitude', exact: true });
  await volume.press('Home');
  for (let i = 1; i <= 5; i++) {
    await volume.press('PageUp');
    await page.waitForFunction(expected => Math.abs(window.__editor.getState().document.nodes.find(n => n.id === 'curve-test').parameters.amplitude[0] - expected) < .00001, 2 * (i / 10) ** 2);
  }
  await page.screenshot({ path: path.join(webRoot, '../build/slider-curves-polished.png') });
  await page.evaluate(async () => { const s = window.__editor.getState(); await s.loadDocument(s.saveDocument()); window.__editor.getState().select('curve-test'); });
  assert.equal(await page.evaluate(() => window.__editor.getState().document.nodes.find(n => n.id === 'curve-test').metadata['org.example.editor'].sliders.frequency.scale), 'logarithmic');
  const reloaded = properties.locator('.parameter-card').filter({ has: page.getByRole('heading', { name: 'frequency', exact: true }) });
  if (!await reloaded.getByLabel('frequency slider scale').isVisible()) await reloaded.getByText('Slider range', { exact: true }).click();
  await reloaded.getByLabel('frequency minimum').fill('0');
  await reloaded.getByLabel('frequency step').fill('100');
  await reloaded.getByRole('button', { name: 'Apply range' }).click();
  await page.waitForFunction(() => window.__editor.getState().document.nodes.find(n => n.id === 'curve-test').metadata['org.example.editor'].sliders.frequency.step === 100);
  await slider.press('Control+Home'); await slider.press('Control+ArrowRight');
  await page.waitForFunction(() => window.__editor.getState().document.nodes.find(n => n.id === 'curve-test').parameters.frequency[0] === 100);
};
