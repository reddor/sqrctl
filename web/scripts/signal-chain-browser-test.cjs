const assert = require('node:assert/strict');
const { chromium } = require('playwright');

(async () => {
  const { createServer } = await import('vite');
  const server = await createServer({ server: { host: '127.0.0.1', port: 5294 } });
  let browser, page;
  try {
    await server.listen();
    browser = await chromium.launch({ executablePath: process.env.SQRCTL_BROWSER || undefined });
    page = await browser.newPage({ viewport: { width: 1300, height: 840 } });
    page.setDefaultTimeout(6000);
    const errors = [];
    page.on('pageerror', e => errors.push(e.message));
    await require('./seed-local-patch.cjs')(page);
    await page.goto(server.resolvedUrls.local[0]);
    await require('./activate-audio.cjs')(page);
    await page.evaluate(() => window.__editor.getState().addStarterInstrument());
    const view = name => page.getByRole('button', { name, exact: true }).click();
    const strip = page.locator('.sound-strip');
    const button = name => strip.getByRole('button', { name, exact: true });
    const card = i => strip.locator('.chain-card').nth(i);
    const wire = i => strip.locator('.chain-wire').nth(i);
    const id = i => card(i).getAttribute('data-chain-node');
    const wait = async count => {
      await page.waitForFunction(n => document.querySelectorAll('.chain-card').length === n && !document.querySelector('.sound-strip').disabled, count);
      assert.equal(await page.evaluate(() => window.__editor.getState().lastError), null);
    };
    const choose = async name => {
      await strip.getByRole('searchbox').fill(name);
      return button(name);
    };
    const snapshot = () => page.evaluate(() => window.__editor.getState().document);
    await view('Arrange');
    await view('Select lane Melody');
    await wait(2);
    await button('Presets').click();
    await (await choose('Plucked string')).dragTo(card(0));
    await strip.getByRole('region', { name: 'Plucked string' }).waitFor();
    await wait(2);
    assert.equal(await card(0).locator('input[type=range]').count(), 3);
    await button('Presets').click();
    await (await choose('Small room')).dragTo(wire(0));
    await wait(3);
    await wire(0).click();
    await button('delay').click();
    await wait(4);
    const delay = await id(1), room = await id(2), instrument = await id(0), mixer = await id(3);
    assert.equal((await snapshot()).nodes.find(n => n.id === delay).type, 'delay');
    const seconds = card(1).getByRole('slider', { name: 'seconds' });
    const box = await seconds.boundingBox();
    assert(box.height > box.width);
    await seconds.click({ position: { x: box.width / 2, y: 8 } });
    await page.waitForFunction(id => window.__editor.getState().document.nodes.find(n => n.id === id).parameters.seconds?.[0] > .25, delay);
    await page.screenshot({ path: '../build/signal-chain-arrange.png' });
    await view('Live');
    await wait(4);
    await card(2).locator('.chain-caption').dragTo(card(1));
    await page.waitForFunction(id => document.querySelectorAll('[data-chain-node]')[1].dataset.chainNode === id, room);
    const doc = await snapshot();
    for (const [from, to] of [[instrument, room], [room, delay], [delay, mixer]]) {
      assert(doc.connections.some(e => e.from === from && e.to === to));
    }
    await page.evaluate(() => window.__editor.getState().undo());
    assert.equal(await id(1), delay);
    await page.evaluate(() => window.__editor.getState().redo());
    assert.equal(await id(1), room);
    await button('Presets').click();
    await (await choose('Soft tremolo')).click();
    await page.screenshot({ path: '../build/signal-chain-presets.png' });
    await card(2).getByRole('button', { name: 'Replace' }).click();
    await strip.getByRole('region', { name: 'Soft tremolo' }).waitFor();
    await wait(4);
    await page.evaluate(() => window.__editor.getState().undo());
    assert.equal(await id(2), delay);
    await card(2).getByRole('button', { name: /actions/ }).click();
    await button('Remove & reconnect').click();
    await wait(3);
    assert((await snapshot()).connections.some(e => e.from === room && e.to === mixer));
    await button('Close signal chain').click();
    await view('Select lane Melody');
    await wait(3);
    await card(0).getByRole('button', { name: /actions/ }).click();
    await button('＋ Parallel instrument').click();
    await (await choose('Teak')).click();
    await strip.getByLabel('Instrument path').waitFor();
    await wait(2);
    await page.setViewportSize({ width: 390, height: 844 });
    await button('＋ Effect').click();
    await button('reverb').click();
    await wait(3);
    await page.screenshot({ path: '../build/signal-chain-mobile.png' });
    await strip.getByLabel('Instrument path').selectOption(instrument);
    await wait(3);
    assert.equal(await id(1), room);
    await view('Arrange');
    await wait(3);
    assert.equal(await id(0), instrument);
    assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth), true);
    assert.deepEqual(errors, []);
    console.log('Arrange and Live signal chain edits passed');
  } catch (error) {
    if (page) {
      console.error(await page.evaluate(() => window.__editor?.getState().lastError));
      await page.screenshot({ path: '../build/signal-chain-failure.png' });
    }
    throw error;
  } finally { await browser?.close(); await server.close(); }
})().catch(error => { console.error(error); process.exitCode = 1; });
