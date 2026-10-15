const assert = require('node:assert/strict');

module.exports = async (page) => {
  const editor = page.getByRole('region', { name: 'Sequencer editor', exact: true });
  const workspace = page.getByRole('navigation', { name: 'Workspace' });
  for (const view of ['Patch', 'Arrange', 'Live']) {
    await page.evaluate(() => window.__editor.getState().openPattern('seq', 'a'));
    await editor.getByLabel('Pattern settings', { exact: true }).click();
    await editor.getByLabel('Pattern name').fill(`Saved from ${view}`);
    for (const label of ['Patch', 'Arrange', 'Live']) assert.equal(await workspace.getByRole('button', { name: label, exact: true }).isEnabled(), true);
    await workspace.getByRole('button', { name: view, exact: true }).click();
    await editor.waitFor({ state: 'hidden' });
    const state = await page.evaluate(() => { const s = window.__editor.getState(); return { workspace: s.workspace, name: s.document.nodes.find(n => n.id === 'seq').data.patterns[0].name }; });
    assert.deepEqual(state, { workspace: view.toLowerCase(), name: `Saved from ${view}` });
    await page.evaluate(() => window.__editor.getState().undo());
    // Returning to the already active workspace also closes an unchanged draft.
    await page.evaluate(() => window.__editor.getState().openPattern('seq', 'a'));
    await workspace.getByRole('button', { name: view, exact: true }).click();
    await editor.waitFor({ state: 'hidden' });
  }
  await page.evaluate(() => window.__editor.getState().openPattern('seq', 'a'));
  await editor.getByLabel('Pattern settings', { exact: true }).click();
  await editor.getByLabel('Pattern name').fill('Keep this draft');
  await page.evaluate(() => window.__editor.setState({ connected: false }));
  await workspace.getByRole('button', { name: 'Patch', exact: true }).click();
  await editor.getByRole('alert').filter({ hasText: 'Reconnect' }).waitFor();
  assert.equal(await editor.getByLabel('Pattern name').inputValue(), 'Keep this draft');
  await page.evaluate(async () => {
    window.__editor.setState({ connected: true });
    const s = window.__editor.getState(), node = s.document.nodes.find(n => n.id === 'seq');
    await s.setNodeData('seq', { ...node.data, patterns: node.data.patterns.map(p => p.id === 'a' ? { ...p, name: 'Other session' } : p) });
  });
  await workspace.getByRole('button', { name: 'Arrange', exact: true }).click();
  await editor.getByRole('alert').filter({ hasText: 'This node changed elsewhere' }).waitFor();
  assert.equal(await editor.getByLabel('Pattern name').inputValue(), 'Keep this draft');
  assert.equal(await page.evaluate(() => window.__editor.getState().workspace), 'live');
  await editor.getByRole('button', { name: 'Discard & close', exact: true }).click();
  await page.evaluate(() => window.__editor.getState().undo());
};
