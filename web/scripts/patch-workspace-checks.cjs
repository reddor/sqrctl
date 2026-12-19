const assert = require('node:assert/strict');
const path = require('node:path');

module.exports = async function checkPatchWorkspace(browser, url) {
  const page = await browser.newPage({ viewport: { width: 1440, height: 900 }, hasTouch: true });
  const errors = [];
  page.on('pageerror', error => errors.push(error.message));
  const button = name => page.getByRole('button', { name, exact: true });
  const canvas = page.locator('.graph-canvas');
  const search = page.getByRole('searchbox', { name: 'Search nodes' });
  const visibleSelection = type => page.waitForFunction(type => {
    const state = window.__editor.getState();
    const node = document.querySelector('.react-flow__node.selected');
    if (!node || !state.document.nodes.some(n => n.id === node.dataset.id && n.type === type)) return false;
    const card = node.getBoundingClientRect(), view = document.querySelector('.react-flow').getBoundingClientRect();
    return card.width > 0 && card.height > 0 && card.left >= view.left && card.top >= view.top &&
      card.right <= view.right && card.bottom <= view.bottom;
  }, type);

  try {
    await require('./seed-local-patch.cjs')(page);
    await page.goto(url);
    await require('./activate-audio.cjs')(page);
    const sources = page.getByRole('button', { name: /^Sources/ });
    await sources.click();
    await canvas.press('/');
    await page.waitForFunction(() => document.activeElement?.getAttribute('aria-label') === 'Search nodes');
    await search.fill('MIDI transpose');
    assert.deepEqual(await page.locator('.palette-item .type').allTextContents(), ['midi.transpose']);
    await search.fill('not-a-node');
    await page.getByText('No matching nodes').waitFor();
    await search.press('Enter');
    assert.equal(await page.locator('.react-flow__node').count(), 2);
    await search.fill('oscillator');
    await search.press('ArrowDown');
    assert.equal(await button('Add oscillator node').evaluate(el => el === document.activeElement), true);
    await page.keyboard.press('Enter');
    await visibleSelection('oscillator');
    await page.keyboard.press('Escape');
    assert.equal(await search.inputValue(), '');
    assert.equal(await sources.getAttribute('aria-expanded'), 'false');
    await button('Zoom to selection').click();
    // React Flow applies fitView on the next frame. Compare the rename
    // against the centered selection, not the previous overview.
    await page.waitForFunction(() => {
      const card = document.querySelector('.react-flow__node.selected').getBoundingClientRect();
      const view = document.querySelector('.react-flow').getBoundingClientRect();
      return Math.abs(card.left + card.width / 2 - view.left - view.width / 2) < 2;
    });
    const before = await page.locator('.react-flow__viewport').evaluate(el => el.style.transform);
    await page.getByLabel('Node name', { exact: true }).fill('Lead / left');
    assert.equal(await page.locator('.react-flow__viewport').evaluate(el => el.style.transform), before);
    await canvas.press('Escape');
    await button('Locate Lead / left').click();
    await visibleSelection('oscillator');

    await page.setViewportSize({ width: 390, height: 844 });
    assert.equal((await canvas.boundingBox()).width, 390);
    assert.equal(await search.isVisible(), false);
    await button('Library').tap();
    await search.fill('gain');
    await search.press('Enter');
    await visibleSelection('gain');
    assert.equal(await search.isVisible(), false);
    await button('Properties').tap();
    await page.getByRole('heading', { name: 'gain', exact: true, level: 3 }).waitFor();
    await page.keyboard.press('Escape');
    assert.equal(await button('Properties').getAttribute('aria-expanded'), 'false');
    await button('Library').tap();
    await button('Presets').tap();
    await page.getByLabel('Search presets').fill('Level control');
    await button('Insert Level control').tap();
    await visibleSelection('group');
    assert.equal(await button('Library').getAttribute('aria-expanded'), 'false');

    // A project opened from the menu must not inherit the previous selection's zoom.
    await page.setViewportSize({ width: 1440, height: 900 });
    page.once('dialog', dialog => dialog.accept());
    await page.getByLabel('Open project file').setInputFiles(path.resolve(__dirname, '../../examples/afterimage.json'));
    await page.waitForFunction(() => {
      const doc = window.__editor.getState().document;
      const nodes = [...document.querySelectorAll('.react-flow__node')];
      if (doc.data.title !== 'Afterimage' || nodes.length !== doc.nodes.filter(n => n.parent === 'root').length) return false;
      const view = document.querySelector('.react-flow').getBoundingClientRect();
      return nodes.every(node => {
        const card = node.getBoundingClientRect();
        return card.width > 0 && card.left >= view.left && card.top >= view.top && card.right <= view.right && card.bottom <= view.bottom;
      });
    });
    assert.equal(await page.evaluate(() => window.__editor.getState().lastError), null);
    assert.deepEqual(errors, []);
  } finally { await page.close(); }
};
