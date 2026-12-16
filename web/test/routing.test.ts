import { describe, expect, it } from 'vitest';
import { routeWires, type Route, type Wire } from '../src/editor/routing';
import { freePosition, type Rect } from '../src/editor/layout';

const wire = (id: string, x1: number, y1: number, x2: number, y2: number): Wire =>
  ({ id, source: { x: x1, y: y1 }, target: { x: x2, y: y2 } });
const block = { x: 400, y: 0, width: 320, height: 106 };

function expectClear(route: Route, card: Rect) {
  for (const { vertical, axis, low, high } of route.segments) {
    const [x, y, w, h] = vertical ? [card.y, card.x, card.height, card.width] : [card.x, card.y, card.width, card.height];
    expect(axis <= y || axis >= y + h || low >= x + w || high <= x).toBe(true);
  }
}

describe('wire routing', () => {
  it('keeps clear paths straight and reroutes only paths blocked by a new card', () => {
    const wires = [wire('dry', 330, 53, 790, 53), wire('wet', 330, 200, 790, 200)];
    const original = routeWires(wires, []);
    expect(original.get('dry')!.segments).toHaveLength(1);
    const changed = routeWires([...wires, wire('more', 330, 240, 790, 310)], [block], original);
    expect(changed.get('wet')).toBe(original.get('wet'));
    expectClear(changed.get('dry')!, block);
    expect(changed.get('dry')!.path).toContain('Q');
  });

  it('assigns deterministic separate lanes and reachable markers for parallel routes', () => {
    const wires = [wire('a', 330, 50, 390, 350), wire('b', 330, 85, 390, 385), wire('c', 330, 120, 390, 420)];
    const routes = routeWires(wires, []);
    expect(routeWires(wires.reverse(), [])).toEqual(routes);
    const tracks = [...routes.values()].map(r => r.segments.find(s => s.vertical)!.axis).sort((a, b) => a - b);
    expect(tracks[1] - tracks[0]).toBeGreaterThanOrEqual(12);
    expect(tracks[2] - tracks[1]).toBeGreaterThanOrEqual(12);
    for (const r of routes.values()) {
      const { x, y } = r.marker;
      expect(r.segments.some(s => s.vertical ? x === s.axis && s.low < y && y < s.high : y === s.axis && s.low < x && x < s.high)).toBe(true);
      for (const t of routes.values()) if (r !== t) expect(Math.hypot(x - t.marker.x, y - t.marker.y)).toBeGreaterThanOrEqual(30);
    }
  });

  it('routes feedback around its own card and keeps close or coincident handles finite', () => {
    const routes = routeWires([wire('loop', 730, 53, 390, 53), wire('short', 740, 40, 740, 40)], [block]);
    for (const r of routes.values()) {
      expectClear(r, block);
      expect(r.path).not.toMatch(/NaN|Infinity/);
      expect(r.segments.length).toBeGreaterThan(1);
    }
  });

  it('leaves room for an inserted card without shifting the original columns', () => {
    const occupied = [block, { ...block, x: 0 }, { ...block, x: 0, y: 146 }];
    const wanted = { ...block, x: 200 };
    const placed = freePosition(wanted, occupied);
    expect(placed).toEqual({ ...wanted, y: -138 });
    expect(freePosition(placed, occupied)).toEqual(placed);
  });
});
