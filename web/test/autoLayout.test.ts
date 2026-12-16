import { describe, expect, it } from 'vitest';
import { autoLayout, type Spacing } from '../src/editor/autoLayout';
import { GRID, type Rect } from '../src/editor/layout';
import { EDITOR_METADATA_KEY, type EngineDocument, type EngineNode } from '../src/editor/types';
import { routeWires } from '../src/editor/routing';
import { toGraph } from '../src/editor/graph';

function node(id: string, type = 'gain', parent = 'root'): EngineNode {
  return { id, type, parent, incarnation: '1', name: id, parameters: {}, data: {},
    metadata: { [EDITOR_METADATA_KEY]: { position: [19, 51] } } };
}

function patch(nodes: EngineNode[], wires: string[][]): EngineDocument {
  return { nodes, data: {}, format: 1, revision: '1', nextId: '10',
    connections: wires.map(([from, to], i) => ({ id: String(i), from, to, input: 'in', output: 'out' })) };
}

function onGrid(rects: Rect[]) {
  for (const a of rects) {
    expect(a.x % GRID === 0 && a.y % GRID === 0).toBe(true);
    for (const b of rects) if (a !== b) {
      expect(a.x + a.width <= b.x || b.x + b.width <= a.x || a.y + a.height <= b.y || b.y + b.height <= a.y).toBe(true);
    }
  }
}

describe('explicit auto layout', () => {
  it('packs loose cards in grid rows and keeps Master beyond every column', () => {
    const loose = Array.from({ length: 10 }, (_, i) => node(String(i)));
    const doc = patch([...loose, node('master','master')], []);
    const r = autoLayout(doc, new Map(), 'root');
    onGrid([...r.values()]);
    expect(new Set(loose.map(n => r.get(n.id)!.x)).size).toBeGreaterThan(1);
    expect(r.get('0')!.y).toBe(r.get('1')!.y);
    expect(loose.every(n => r.get(n.id)!.x < r.get('master')!.x)).toBe(true);
  });

  it('keeps modulation near the processor while preserving public inputs on the left', () => {
    const doc = patch([node('input','group.input'), node('constant'), node('filter'), node('tone'), node('level')],
      [['input','filter'], ['filter','tone'], ['tone','level'], ['constant','level']]);
    const r = autoLayout(doc, new Map(), 'root');
    expect(r.get('input')!.x).toBe(0);
    expect(r.get('constant')!.x).toBe(r.get('tone')!.x);
    onGrid([...r.values()]);
  });

  it('separates independent chains, honors measured heights and increases both gaps with spacing', () => {
    const doc = patch(['a', 'b', 'c', 'd', 'e'].map(id => node(id)), [['a','d'], ['b','c'], ['e','d']]);
    const original = structuredClone(doc);
    let pitch = 0, gap = 0;
    for (const spacing of ['Compact', 'Balanced', 'Spacious'] as Spacing[]) {
      const options = { spacing, heights: new Map([['a', 371]]) };
      const rects = autoLayout(doc, new Map(), 'root', options);
      onGrid([...rects.values()]);
      const a = rects.get('a')!, b = rects.get('b')!, d = rects.get('d')!, e = rects.get('e')!;
      expect(d.x - a.x).toBeGreaterThan(pitch);
      expect(e.y - a.y - a.height).toBeGreaterThan(gap);
      expect(b.y).toBeGreaterThan(e.y);
      expect(rects.get('c')!.y).toBe(b.y);
      expect(a.height).toBe(371);
      pitch = d.x - a.x;
      gap = e.y - a.y - a.height;
      expect(autoLayout(doc, new Map(), 'root', options)).toEqual(rects);
    }
    expect(doc).toEqual(original);
  });

  it('keeps branching sources aligned with their destinations instead of crossing by ID order', () => {
    const doc = patch(['a', 'b', 'c', 'd', 'sum'].map(id => node(id)),
      [['a','d'], ['b','c'], ['c','sum'], ['d','sum']]);
    const r = autoLayout(doc, new Map(), 'root');
    expect((r.get('a')!.y - r.get('b')!.y) * (r.get('d')!.y - r.get('c')!.y)).toBeGreaterThan(0);
  });

  it('keeps feedback returns outside the forward chain and places all group outputs on the right', () => {
    const doc = patch([node('input', 'group.input'), node('sum'), node('delay'), node('return', 'feedback'),
      node('dry', 'group.output'), node('wet', 'group.output')],
      [['return','sum'], ['sum','delay'], ['delay','return'], ['input','sum'], ['input','dry'], ['delay','wet']]);
    const r = autoLayout(doc, new Map(), 'root');
    onGrid([...r.values()]);
    const xs = ['input','sum','delay','return','wet'].map(id => r.get(id)!.x);
    expect(xs.every((x, i) => !i || x > xs[i - 1])).toBe(true);
    expect(r.get('dry')!.x).toBe(r.get('wet')!.x);
    const cards = [{ x: 0, y: 0, width: 320, height: 100 }, { x: 400, y: 180, width: 320, height: 100 }];
    const route = routeWires([{ id: 'loop', source: { x: 730, y: 220 }, target: { x: -10, y: 50 }, feedback: true }], cards).get('loop')!;
    expect(route.segments[2].axis < 0 || route.segments[2].axis > 280).toBe(true);
  });

  it('respects implicit mixer routing across groups, including sends, without rearranging children', () => {
    const channel = node('channel', 'mixer.channel', 'track');
    channel.data = { sends: { echo: 'out' } };
    const doc = patch([node('track','group'), channel, node('echo','mixer.sendto'), node('mixer-sum','mixer.sum'),
      node('master','master')], [['mixer-sum','master']]);
    const r = autoLayout(doc, new Map(), 'root');
    expect(r.get('track')!.x).toBeLessThan(r.get('mixer-sum')!.x);
    expect(r.get('track')!.x).toBeLessThan(r.get('echo')!.x);
    expect(r.get('master')!.x).toBeGreaterThan(r.get('mixer-sum')!.x);
    expect(r.get('channel')).toMatchObject({ x: 19, y: 51 });
  });

  it('protects locked cards even in a mixed selection and routes around fixed siblings', () => {
    const locked = node('locked');
    locked.metadata[EDITOR_METADATA_KEY] = { positionLocked: true, position: [13, 57] };
    const doc = patch([locked, node('a'), node('b'), node('other')], [['a','b']]);
    const r = autoLayout(doc, new Map(), 'root', { selection: ['locked', 'a', 'b'] });
    expect(r.get('locked')).toMatchObject({ x: 13, y: 57 });
    expect(r.get('other')).toMatchObject({ x: 19, y: 51 });
    expect(r.get('a')!.y).toBeGreaterThan(57 + r.get('locked')!.height);
    expect(toGraph(doc, new Map()).nodes.find(n => n.id === 'locked')!.draggable).toBe(false);
  });

  it('does not gradually shift a selection when a fixed sibling blocks its tallest column', () => {
    const doc = patch(['a', 'b', 'sum', 'fixed'].map(id => node(id)), [['a','sum'], ['b','sum']]);
    const options = { selection: ['a', 'b', 'sum'], heights: new Map([['a', 150], ['b', 280], ['fixed', 330]]) };
    const first = autoLayout(doc, new Map(), 'root', options);
    for (const n of doc.nodes) {
      const { x, y } = first.get(n.id)!;
      n.metadata[EDITOR_METADATA_KEY] = { position: [x, y] };
    }
    expect(autoLayout(doc, new Map(), 'root', options)).toEqual(first);
  });
});
