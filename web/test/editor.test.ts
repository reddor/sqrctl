import { describe, it, expect } from 'vitest';
import { DocumentModel } from '../src/editor/model';
import { initialPositionOps, toGraph } from '../src/editor/graph';
import { layoutDocument, resolvePositions } from '../src/editor/layout';
import { autoLayout } from '../src/editor/autoLayout';
import type { EngineDocument, NodeTypeDescriptor } from '../src/editor/types';

// A minimal but realistic engine document: an oscillator → gain → output chain
// plus a nested instrument group, mirroring what the engine's snapshot returns.
const fixture = (): EngineDocument => ({
  format: 1,
  revision: '3',
  nextId: '9',
  nodes: [
    { id: 'root', type: 'group', parent: '', incarnation: '1', parameters: {}, data: {}, name: 'Root', metadata: {} },
    { id: 'osc', type: 'oscillator', parent: 'root', incarnation: '2', parameters: { frequency: [440], amplitude: [0.1] }, data: {}, name: 'Osc', metadata: {} },
    { id: 'gain', type: 'gain', parent: 'root', incarnation: '3', parameters: { gain: [0.5] }, data: {}, name: 'Gain', metadata: {} },
    { id: 'out', type: 'audio.output', parent: 'root', incarnation: '4', parameters: {}, data: {}, name: 'Out', metadata: {} },
    { id: 'inst', type: 'instrument', parent: 'root', incarnation: '5', parameters: {}, data: { voices: 8 }, name: 'Synth', metadata: {} },
    { id: 'inst-note', type: 'note', parent: 'inst', incarnation: '6', parameters: {}, data: {}, name: '', metadata: {} },
  ],
  connections: [
    { id: 'c1', from: 'osc', output: 'out', to: 'gain', input: 'in' },
    { id: 'c2', from: 'gain', output: 'out', to: 'out', input: 'in' },
    { id: 'c3', from: 'inst-note', output: 'pitch', to: 'inst', input: 'midi' },
  ],
  data: {},
});

const types = new Map<string, NodeTypeDescriptor>(
  [
    ['oscillator', { type: 'oscillator', version: 1, inputs: [{ id: 'frequency', kind: 'signal', default: [440] }, { id: 'amplitude', kind: 'signal', default: [1] }], outputs: [{ id: 'out', kind: 'signal' }] }],
    ['gain', { type: 'gain', version: 1, inputs: [{ id: 'in', kind: 'signal' }, { id: 'gain', kind: 'signal', default: [1] }], outputs: [{ id: 'out', kind: 'signal' }] }],
    ['audio.output', { type: 'audio.output', version: 1, inputs: [{ id: 'in', kind: 'signal' }], outputs: [] }],
    ['instrument', { type: 'instrument', version: 1, inputs: [{ id: 'midi', kind: 'midi' }], outputs: [] }],
    ['note', { type: 'note', version: 1, inputs: [], outputs: [{ id: 'pitch', kind: 'signal' }, { id: 'gate', kind: 'signal' }, { id: 'velocity', kind: 'signal' }] }],
  ],
);

describe('persistent canvas layout', () => {
  it('keeps auto-placed cards still through topology and height changes, without editing the protocol snapshot', () => {
    const raw = fixture(), before = structuredClone(raw);
    resolvePositions(before, null, types);
    const after = structuredClone(raw);
    after.connections.shift();
    after.nodes[2].parameters.in = [1, 1, 1];
    resolvePositions(after, before, types);
    expect(after.nodes.map(n => n.metadata)).toEqual(before.nodes.map(n => n.metadata));
    expect(raw).toEqual(fixture());
    const changes = initialPositionOps(raw, before, [{ op: 'disconnect', id: 'c1' },
      { op: 'node.metadata.set', id: 'gain', key: 'org.example.editor', value: { position: [1, 2] } }]);
    expect(changes.map(op => op.id)).toEqual(['osc', 'out', 'inst']);
    const move = initialPositionOps(raw, before, [{ op: 'node.metadata.set', id: 'osc', key: 'org.example.editor', value: { position: [5, 0] } }]);
    expect(move.map(op => op.id)).toEqual(['gain', 'out', 'inst']);
    const batch = Array(600).fill({ op: 'disconnect', id: 'c1' });
    expect(initialPositionOps(raw, before, batch).map(op => op.id)).toEqual(['osc', 'gain', 'out', 'inst']);
  });

  it('honors explicit positions, including remote edits, and forgets the layout of replaced nodes', () => {
    const before = fixture(), after = fixture();
    before.nodes[1].metadata = { 'org.example.editor': { position: [83, 91] } };
    before.nodes[2].metadata = { 'org.example.editor': { position: [517, 96] } };
    after.nodes[1].incarnation = '100';
    after.nodes[2].metadata = { 'org.example.editor': { position: [700, 33] } };
    resolvePositions(after, before, types);
    const rects = layoutDocument(after, types);
    expect(rects.get('osc')).toMatchObject({ x: 0, y: 0 });
    expect(rects.get('gain')).toMatchObject({ x: 700, y: 33 });
  });

  it('replaces malformed imported coordinates without losing other metadata', () => {
    const doc = fixture();
    doc.nodes[1].metadata = { 'org.example.editor': { position: { x: 8 }, color: 'green' } };
    resolvePositions(doc, null, types);
    expect(doc.nodes[1].metadata['org.example.editor']).toEqual({ position: [0, 0], color: 'green' });
  });

  it('arranges only requested nodes and leaves room for fixed siblings', () => {
    const doc = fixture();
    resolvePositions(doc, null, types);
    doc.nodes[2].metadata = { 'org.example.editor': { position: [1400, 360] } };
    doc.nodes[4].metadata = { 'org.example.editor': { position: [400, 0] } };
    const before = layoutDocument(doc, types);
    const arranged = autoLayout(doc, types, 'root', { selection: ['osc', 'gain'] });
    for (const id of ['inst', 'inst-note', 'out']) expect(arranged.get(id)).toEqual(before.get(id));
    expect(arranged.get('gain')!.x).toBe(418);
    expect(arranged.get('gain')!.y).toBeGreaterThan(arranged.get('inst')!.height);
  });
});

describe('DocumentModel', () => {
  it('stores a snapshot and reports readiness', () => {
    const model = new DocumentModel(fixture());
    expect(model.ready).toBe(true);
    expect(model.node('osc')?.type).toBe('oscillator');
    expect(model.revision).toBe('3');
  });

  it('applies an RFC 6902 patch to a parameter', () => {
    const model = new DocumentModel(fixture());
    model.applyPatch([
      { op: 'replace', path: '/nodes/1/parameters/frequency', value: [220] },
      { op: 'replace', path: '/revision', value: '4' },
    ]);
    expect(model.node('osc')?.parameters.frequency).toEqual([220]);
    expect(model.revision).toBe('4');
  });

  it('applies an added node and connection', () => {
    const model = new DocumentModel(fixture());
    model.applyPatch([
      {
        op: 'add',
        path: '/nodes/-',
        value: { id: 'clip', type: 'clip', parent: 'root', incarnation: '7', parameters: {}, data: {}, name: '', metadata: {} },
      },
      { op: 'add', path: '/connections/-', value: { id: 'c9', from: 'clip', output: 'out', to: 'gain', input: 'gain' } },
    ]);
    expect(model.node('clip')?.type).toBe('clip');
    expect(model.edgesOf('gain')).toHaveLength(3);
  });
});

describe('toGraph', () => {
  it('shows only direct children of the current canvas', () => {
    const { nodes } = toGraph(fixture(), types);
    expect(nodes.map((n) => n.id)).not.toContain('root');
    expect(nodes).toHaveLength(4);
    expect(nodes.map((n) => n.id)).not.toContain('inst-note');
    expect(toGraph(fixture(), types, 'inst').nodes.map((n) => n.id)).toEqual(['inst-note']);
  });

  it('marks group/instrument nodes as compact modules', () => {
    const { nodes } = toGraph(fixture(), types);
    const inst = nodes.find((n) => n.id === 'inst');
    expect(inst?.type).toBe('groupNode');
    expect(inst?.width).toBe(320);
    const osc = nodes.find((n) => n.id === 'osc');
    expect(osc?.type).toBe('sqrctlNode');
  });

  it('shows only connections whose endpoints are visible', () => {
    const { edges } = toGraph(fixture(), types);
    expect(edges).toHaveLength(2);
    expect(toGraph(fixture(), types, 'inst').edges).toEqual([]);
  });
});

describe('layoutDocument', () => {
  it('assigns a rect to every node', () => {
    const rects = layoutDocument(fixture());
    expect(rects.size).toBeGreaterThan(0);
    for (const [id, rect] of rects) {
      expect(rect.width).toBeGreaterThan(0);
      expect(rect.height).toBeGreaterThan(0);
      void id;
    }
  });

  it('places downstream nodes to the right of their sources', () => {
    const rects = layoutDocument(fixture());
    const osc = rects.get('osc')!;
    const out = rects.get('out')!;
    expect(out.x).toBeGreaterThanOrEqual(osc.x);
  });
});
