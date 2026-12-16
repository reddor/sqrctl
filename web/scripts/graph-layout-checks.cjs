const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const path = require('node:path');

module.exports = async function graphLayoutChecks({ page, drop, paletteNode, snapshot }) {
  const call = (name, ...args) => page.evaluate(([name, args]) => window.__editor.getState()[name](...args), [name, args]);
  const position = node => node.metadata['org.example.editor'].position;
  const load = async (name, group, wire) => {
    assert(await call('loadDocument', await fs.readFile(path.join(__dirname, '../../examples', name + '.json'), 'utf8')));
    await call('navigateToGroup', group);
    await page.locator(`[data-connection-center="${wire}"]`).waitFor();
    await page.getByRole('button', { name: /fit view/i }).click();
    await page.waitForTimeout(350);
  };
  const rendered = () => page.locator('.react-flow__node').evaluateAll(nodes =>
    Object.fromEntries(nodes.map(n => [n.dataset.id, n.style.transform])));
  await load('afterimage', 'bass-synth', 'afterimage-wire-56');
  const before = await rendered();
  await call('disconnectEdge', 'afterimage-wire-56');
  await page.locator('[data-connection-center="afterimage-wire-56"]').waitFor({ state: 'detached' });
  assert.deepEqual(await rendered(), before);
  const card = page.locator('.react-flow__node[data-id="bass-sub"]');
  await card.locator('.head').click();
  const sub = async () => position((await snapshot(page)).nodes.find(n => n.id === 'bass-sub'));
  const [x, y] = await sub();
  await card.press('ArrowRight');
  await page.waitForFunction(x => window.__editor.getState().document.nodes.find(n => n.id === 'bass-sub')
    .metadata['org.example.editor'].position[0] === x + 5, x);
  await call('connectPorts', 'bass-note', 'pitch', 'bass-osc', 'frequency');
  await page.waitForFunction(() => document.querySelectorAll('[data-connection-center]').length === 14);
  assert.deepEqual(await sub(), [x + 5, y]);
  const after = await rendered();
  assert.notEqual(after['bass-sub'], before['bass-sub']);
  assert.deepEqual({ ...after, 'bass-sub': before['bass-sub'] }, before);

  await call('selectMany', ['bass-sub', 'bass-osc']);
  const unarranged = await snapshot(page);
  await card.locator('.head').click({ button: 'right' });
  await page.getByRole('menuitem', { name: 'Auto Layout Selection' }).click();
  await page.waitForFunction(() => window.__editor.getState().undoLabel === 'Auto Layout Selection');
  const arranged = await snapshot(page);
  const fixed = doc => doc.nodes.filter(n => n.id !== 'bass-sub' && n.id !== 'bass-osc');
  assert.deepEqual(fixed(arranged), fixed(unarranged));
  assert.notDeepEqual(arranged, unarranged);
  await call('undo');
  assert.deepEqual(await snapshot(page), unarranged);
  await call('arrange', 'bass-synth');
  assert.notDeepEqual(await snapshot(page), unarranged);
  await call('undo');
  assert.deepEqual(await snapshot(page), unarranged);

  // The old paths shared the same insertion center at fit zoom. A Gain
  // intended for swell → bend used to split pressure → edge instead.
  await load('night-ferry', 'lead-voice', 'nf-272');
  await page.getByRole('button', { name: 'Nodes', exact: true }).click();
  await page.getByRole('searchbox', { name: 'Search nodes' }).fill('gain');
  const original = await snapshot(page);
  // A drop halfway between two nearby markers must ask before editing.
  const tie = await page.evaluate(() => {
    // Measure the actual routes. The two nearest markers can change when
    // the router has enough room to use another lane.
    const markers = [...document.querySelectorAll('[data-connection-center]')].map(el => {
      const r = el.querySelector('circle').getBoundingClientRect();
      return { id: el.dataset.connectionCenter, x: r.left + r.width / 2, y: r.top + r.height / 2 };
    });
    const distance = (x, y, p) => Math.hypot(x - p.x, y - p.y);
    for (const [i, a] of markers.entries()) for (const b of markers.slice(i + 1)) {
      if (distance(a.x, a.y, b) >= 24) continue;
      const x = Math.round((a.x + b.x) / 2), y = Math.round((a.y + b.y) / 2);
      for (let clientX = x - 2; clientX <= x + 2; clientX++) for (let clientY = y - 2; clientY <= y + 2; clientY++) {
        const l = distance(clientX, clientY, a), r = distance(clientX, clientY, b);
        if (Math.max(l, r) >= 12 || Math.abs(l - r) >= .95) continue;
        if (markers.some(p => p !== a && p !== b && distance(clientX, clientY, p) < Math.min(l, r) + 1)) continue;
        return { clientX, clientY, ids: [a.id, b.id].sort() };
      }
    }
  });
  assert(tie, 'Two markers have intersecting drop areas at overview zoom');
  const dataTransfer = await page.evaluateHandle(() => {
    const data = new DataTransfer();
    data.setData('application/sqrctl-node', 'gain');
    return data;
  });
  await page.locator('.react-flow__pane').dispatchEvent('drop', { clientX: tie.clientX, clientY: tie.clientY, dataTransfer });
  const menu = page.getByRole('menu', { name: 'Graph actions' });
  await menu.waitFor();
  assert.match(await menu.textContent(), /Choose a wire/);
  assert.equal(await menu.getByRole('menuitem').count(), 2);
  assert.deepEqual((await menu.locator('kbd').allTextContents()).sort(), tie.ids);
  await page.keyboard.press('Escape');
  await menu.waitFor({ state: 'detached' });
  assert.deepEqual(await snapshot(page), original);
  const preview = await drop(paletteNode('gain'), 'nf-272');
  await page.waitForFunction(() => {
    const s = window.__editor.getState();
    return s.document.connections.some(e => e.id === 'nf-272' && e.from === s.selected);
  });
  const result = await snapshot(page);
  const added = result.nodes.find(n => n.id === result.connections.find(e => e.id === 'nf-272').from);
  assert.equal(added.type, 'gain');
  assert.deepEqual(position(added), preview);
  assert.deepEqual(result.nodes.filter(n => n.id !== added.id), original.nodes);
  assert.deepEqual(result.connections.find(e => e.id === 'nf-285'), original.connections.find(e => e.id === 'nf-285'));
  const inserted = page.locator(`.react-flow__node[data-id="${added.id}"]`);
  await inserted.waitFor();
  assert(await inserted.evaluate(el => {
    const a = el.getBoundingClientRect();
    return [...document.querySelectorAll('.react-flow__node')].every(other => {
      const b = other.getBoundingClientRect();
      return el === other || a.right <= b.left || a.left >= b.right || a.bottom <= b.top || a.top >= b.bottom;
    });
  }), 'The inserted node must fit in clear space');
  await call('undo');
  assert.deepEqual(await snapshot(page), original);
  await call('redo');
  assert.deepEqual(await snapshot(page), result);
  console.log('PASS wire tracing, stable connections, keyboard movement, arrange, dense-graph insertion and preview');
};
