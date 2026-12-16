import type { Rect } from './layout';

export type Point = { x: number; y: number };
export type Wire = { id: string; source: Point; target: Point; feedback?: boolean };
type Segment = { vertical: boolean; axis: number; low: number; high: number };
export interface Route extends Wire {
  path: string;
  segments: Segment[];
  marker: Point;
}

function segments(points: Point[]): Segment[] {
  return points.slice(1).map((b, i) => {
    const a = points[i], vertical = a.x === b.x;
    const start = vertical ? a.y : a.x, end = vertical ? b.y : b.x;
    return { vertical, axis: vertical ? a.x : a.y, low: Math.min(start, end), high: Math.max(start, end) };
  });
}

// Keep horizontal tangents at the handles. Round only the final choice, so
// scoring a candidate never needs an SVG element or a DOM measurement.
function rounded(points: Point[]) {
  const last = points.at(-1)!;
  let d = `M${points[0].x} ${points[0].y}`;
  for (let i = 1; i < points.length - 1; ++i) {
    const { x, y } = points[i], a = points[i - 1], b = points[i + 1];
    const radius = Math.min(7, Math.hypot(a.x - x, a.y - y) / 2, Math.hypot(b.x - x, b.y - y) / 2);
    const near = (p: Point) => `${x + radius * Math.sign(p.x - x)},${y + radius * Math.sign(p.y - y)}`;
    d += ` L${near(a)} Q${x},${y} ${near(b)}`;
  }
  return d + ` L${last.x} ${last.y}`;
}

function hits(s: Segment, r: Rect) {
  const x = s.vertical ? s.axis : s.low, y = s.vertical ? s.low : s.axis;
  return x < r.x + r.width + 5 && y < r.y + r.height + 5 &&
    (s.vertical ? s.axis : s.high) > r.x - 5 && (s.vertical ? s.high : s.axis) > r.y - 5;
}

// Use the same pitch for detour candidates and lane clearance so a wide
// grid column can carry more independent wires in a dense fan-out.
const lane = 12;
const offsets = [lane, 2 * lane, 3 * lane, 4 * lane, 5 * lane];
const reach = offsets[offsets.length - 1];

// Penalize long shared runs much more than isolated crossings. Very short
// common stubs are unavoidable for wires leaving or entering the same port.
function conflict(s: Segment, other: Segment) {
  if (s.vertical !== other.vertical) {
    return s.low < other.axis && other.axis < s.high && other.low < s.axis && s.axis < other.high ? 40 : 0;
  }
  if (Math.abs(s.axis - other.axis) >= lane) return 0;
  const overlap = Math.min(s.high, other.high) - Math.max(s.low, other.low);
  if (overlap <= 0) return 0;
  return (overlap > 24 ? 230 : 0) + (s.axis === other.axis ? Math.min(overlap, 200) * 1.5 : 0);
}

const length = (w: Wire) => Math.abs(w.source.x - w.target.x) + Math.abs(w.source.y - w.target.y);
const same = (a: Point, b: Point) => Math.abs(a.x - b.x) < .01 && Math.abs(a.y - b.y) < .01;

function choose(wire: Wire, cards: Rect[], used: Segment[], channels: number[], dense: boolean) {
  const { source: a, target: b } = wire;
  const gap = b.x - a.x, mid = (a.x + b.x) / 2;
  const direct = length(wire);
  // Limit collision checks to the candidate corridor. Expand vertically
  // only if a detour is needed. This keeps local edits cheap on large canvases.
  const xMin = Math.min(a.x, b.x - reach) - lane, xMax = Math.max(a.x + reach, b.x) + lane;
  const nearby = (yMin: number, yMax: number) => used.filter(s => s.vertical
    ? s.axis > xMin && s.axis < xMax && s.low < yMax && s.high > yMin
    : s.axis > yMin && s.axis < yMax && s.low < xMax && s.high > xMin);
  const top = Math.min(a.y, b.y), bottom = Math.max(a.y, b.y);
  let tracks = nearby(top - lane, bottom + lane);
  const obstacles = cards.filter(r => r.x < xMax && r.x + r.width > xMin);
  let blockers = obstacles.filter(r => r.y < bottom + 5 && r.y + r.height > top - 5);
  let best = Infinity, chosen: Point[] = [];
  const score = (points: Point[], penalty = 0) => {
    let cost = (points.length - 2) * 10 + penalty;
    for (const s of segments(points)) {
      cost += (s.high - s.low) * .035;
      if (blockers.some(r => hits(s, r))) cost += 100000;
      if (cost >= best) return;
      for (const prior of tracks) {
        cost += conflict(s, prior);
        if (cost >= best) return;
      }
    }
    best = cost;
    chosen = points;
  };

  if (gap > 0 && a.y === b.y) score([a, b]);
  else if (gap >= 20) {
    for (const x of new Set([mid, a.x + 10, b.x - 10, a.x + 22, b.x - 22, a.x + 34, b.x - 34, a.x + 46, b.x - 46])) {
      if (x >= a.x + 9 && x <= b.x - 9) score([a, { x, y: a.y }, { x, y: b.y }, b]);
    }
  }

  // A backwards wire, an obstructed route, or a contested lane can use
  // a clear row above/below the cards. Bound the number of rows considered.
  if (!chosen.length || best >= 100000 || (gap > 100 && best > direct * .035 + 40)) {
    const center = (a.y + b.y) / 2;
    // Skip rows that would cross a card for every possible pair of bends.
    const low = gap > 0 ? a.x + reach : b.x;
    const high = gap > 0 ? b.x - reach : a.x;
    const between = low > high ? [] : obstacles.filter(r => r.x < high + 5 && r.x + r.width > low - 5);
    const rows = [center, Math.min(a.y, b.y) - 48, Math.max(a.y, b.y) + 48, ...channels];
    rows.sort((u, v) => Math.abs(u - center) - Math.abs(v - center));
    // Let feedback return around the outside of its chain. Keep interior
    // lanes as a fallback if a fixed card obstructs both outer approaches.
    const outside = wire.feedback && gap < 0
      ? [Math.min(top, ...between.map(r => r.y)) - 30, Math.max(bottom, ...between.map(r => r.y + r.height)) + 30]
      : [];
    const clear: number[] = [];
    for (const y of new Set([...outside, ...rows])) {
      if (Math.min(Math.abs(a.y - y), Math.abs(b.y - y)) < 10 ||
          between.some(r => r.y - 5 < y && y < r.y + r.height + 5)) continue;
      clear.push(y);
      // Bound the search on very large graphs, pairing equal offsets there.
      if (clear.length >= (dense ? 4 : 12)) break;
    }
    const min = Math.min(top, ...clear), max = Math.max(bottom, ...clear);
    tracks = nearby(min - lane, max + lane);
    blockers = obstacles.filter(r => r.y < max + 5 && r.y + r.height > min - 5);
    for (const y of clear) {
      // Avoid going around a whole stack to save just one crossing.
      const detour = Math.max(0, top - y - 220, y - bottom - 220);
      const inside = outside.length && y > outside[0] && y < outside[1];
      const penalty = detour * .2 + (inside ? 500 : 0);
      for (const left of offsets) for (const right of offsets) {
        if (dense && left !== right) continue;
        const x1 = a.x + left, x2 = b.x - right;
        if (Math.abs(x1 - x2) < 10) continue;
        score([a, { x: x1, y: a.y }, { x: x1, y }, { x: x2, y }, { x: x2, y: b.y }, b], penalty);
      }
    }
  }
  return { ...wire, path: rounded(chosen), segments: segments(chosen), marker: a };
}

// A drop marker belongs on a clear straight section of the *routed* wire.
// Reserve space for the most constrained (usually shortest) wires first.
function marker(route: Route, cards: Rect[], reserved: Point[]) {
  const total = route.segments.reduce((sum, s) => sum + s.high - s.low, 0);
  let best = -Infinity, result = route.source, travelled = 0, start = route.source;
  for (const s of route.segments) {
    const size = s.high - s.low, begin = s.vertical ? start.y : start.x;
    const sign = begin === s.low ? 1 : -1;
    const point = (t: number) => s.vertical ? { x: s.axis, y: begin + sign * t } : { x: begin + sign * t, y: s.axis };
    const inset = Math.min(size / 2, 9);
    const nearby = (x: number, y: number, width: number, height: number, margin: number) =>
      (s.vertical ? x : y) - margin < s.axis && (s.vertical ? x + width : y + height) + margin > s.axis &&
      (s.vertical ? y : x) - margin < s.high && (s.vertical ? y + height : x + width) + margin > s.low;
    const blocks = cards.filter(r => nearby(r.x, r.y, r.width, r.height, 26));
    const markers = reserved.filter(p => nearby(p.x, p.y, 0, 0, 50));
    const steps = Math.min(16, Math.max(1, Math.ceil(size / 12))) * 2;
    for (let i = 0; i <= steps; i++) {
      const t = inset + (size - 2 * inset) * i / steps;
      const { x, y } = point(t);
      let clearance = 26, spacing = 50;
      for (const r of blocks) {
        const dx = Math.max(0, r.x - x, x - r.x - r.width);
        const dy = Math.max(0, r.y - y, y - r.y - r.height);
        if (dx < clearance && dy < clearance) clearance = Math.min(clearance, Math.sqrt(dx * dx + dy * dy));
      }
      for (const p of markers) {
        const dx = p.x - x, dy = p.y - y;
        if (Math.abs(dx) < spacing && Math.abs(dy) < spacing) spacing = Math.min(spacing, Math.sqrt(dx * dx + dy * dy));
      }
      const score = clearance * 2 + spacing * 3 + Math.min(t, size - t, 16) - Math.abs(travelled + t - total / 2) * .08
        - (clearance < 16 || spacing < 30 ? 10000 : 0);
      if (score > best) { best = score; result = { x, y }; }
    }
    travelled += size;
    start = point(size);
  }
  return result;
}

export function routeWires(wires: Wire[], cards: Rect[], previous?: Map<string, Route>): Map<string, Route> {
  const routes = new Map<string, Route>(), used: Segment[] = [], reserved: Point[] = [];
  const channels = [...new Set(cards.flatMap(r => [r.y - 16, r.y + r.height + 16, r.y - 30, r.y + r.height + 30]))].sort((a, b) => a - b);
  const pending: Wire[] = [];
  for (const w of wires) {
    const old = previous?.get(w.id);
    if (old && w.feedback === old.feedback && same(w.source, old.source) && same(w.target, old.target) && !old.segments.some(s => cards.some(r => hits(s, r)))) {
      routes.set(w.id, old);
      used.push(...old.segments);
      reserved.push(old.marker);
    } else pending.push(w);
  }
  pending.sort((a, b) => length(a) - length(b) || a.id.localeCompare(b.id));
  for (const wire of pending) {
    const route = choose(wire, cards, used, channels, wires.length > 128);
    route.marker = marker(route, cards, reserved);
    routes.set(wire.id, route);
    used.push(...route.segments);
    reserved.push(route.marker);
  }
  return routes;
}

// Compare alternate card orders using the same clearance and shared-lane
// penalties as the renderer, including detours forced by fixed cards.
export function routingCost(wires: Wire[], cards: Rect[]) {
  const prior: Segment[] = [];
  let cost = 0;
  for (const route of routeWires(wires, cards).values()) {
    for (const s of route.segments) {
      cost += (s.high - s.low) * .035 + 10;
      if (cards.some(r => hits(s, r))) cost += 100000;
      for (const other of prior) cost += conflict(s, other);
    }
    prior.push(...route.segments);
  }
  return cost;
}
