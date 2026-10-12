const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
module.exports = async (page, root) => {
  assert(await page.evaluate(json => window.__editor.getState().loadDocument(json), fs.readFileSync(path.join(root, 'examples/percussion-strings-showcase.json'), 'utf8')));
  const id = await page.evaluate(() => { const s = window.__editor.getState(), n = s.document.nodes.find(n => n.type === 'noise.color'); s.navigateToGroup(n.parent); s.select(n.id); return n.id; });
  const initial = await page.getByLabel('Noise color').inputValue();
  for (const color of ['blue', 'brown', 'pink', 'white']) {
    await page.getByLabel('Noise color').selectOption(color);
    const apply = page.getByRole('button', { name: 'Apply settings', exact: true });
    if (await apply.isEnabled()) {
      await apply.click();
      await page.waitForFunction(({ id, color }) => window.__editor.getState().document.nodes.find(n => n.id === id).data.color === color, { id, color });
    }
    assert.equal(await page.evaluate(() => window.__editor.getState().lastError), null);
  }
  await page.evaluate(() => window.__editor.getState().undo());
  assert.equal(await page.getByLabel('Noise color').inputValue(), 'pink');
  assert.equal(initial, 'pink');
};
