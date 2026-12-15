import { describe, expect, it, afterEach } from 'vitest';
import { groupPath, survivingGroup } from '../src/editor/navigation';
import { layoutDocument } from '../src/editor/layout';
import { defaultAddPosition, toGraph } from '../src/editor/graph';
import { useEditor } from '../src/editor/store';
import { EDITOR_METADATA_KEY as KEY, type EngineNode, type EngineDocument } from '../src/editor/types';

const node = (id: string, type: string, parent: string): EngineNode => ({ id, type, parent, incarnation: id, name: id, data: {}, metadata: {}, parameters: {} });
const fixture = (): EngineDocument => ({ format: 1, revision: '1', nextId: '10', data: {},
  nodes: [node('root', 'group', ''), node('Synth', 'instrument', 'root'), node('Effects', 'group', 'Synth'), node('gain', 'gain', 'Effects'), node('out', 'audio.output', 'root')], connections: [],
});
const initialState = useEditor.getState();
afterEach(() => useEditor.setState(initialState));

describe('hierarchy navigation', () => {
  it('builds root-to-group breadcrumbs, including instruments and names', () => {
    expect(groupPath(fixture(), 'Effects').map((n) => n.name)).toEqual(['root', 'Synth', 'Effects']);
    expect(groupPath(fixture(), 'root').map((n) => n.id)).toEqual(['root']);
    expect(groupPath(fixture(), 'gain')).toEqual([]);
  });
  it('rejects broken and cyclic paths', () => {
    const doc = fixture();
    doc.nodes.find((n) => n.id === 'Synth')!.parent = 'Effects';
    expect(groupPath(doc, 'Effects')).toEqual([]);
    expect(groupPath(doc, 'missing')).toEqual([]);
  });
  it('returns to the nearest surviving ancestor after a deletion', () => {
    const previous = fixture();
    const doc = fixture();
    doc.nodes = doc.nodes.filter((n) => n.id !== 'Effects');
    expect(survivingGroup(doc, previous, 'Effects')).toBe('Synth');
    doc.nodes = doc.nodes.filter((n) => n.id !== 'Synth');
    expect(survivingGroup(doc, previous, 'Effects')).toBe('root');
  });
  it('clears selection on navigation and excludes hidden nodes from selection', () => {
    useEditor.setState({ document: fixture() });
    useEditor.getState().selectMany(['Synth', 'gain']);
    expect(useEditor.getState().selectedIds).toEqual(['Synth']);
    useEditor.getState().navigateToGroup('Effects');
    expect(useEditor.getState().currentGroup).toBe('Effects');
    expect(useEditor.getState().selectedIds).toEqual([]);
    useEditor.getState().selectMany(['Synth', 'gain']);
    expect(useEditor.getState().selectedIds).toEqual(['gain']);
    useEditor.getState().navigateToGroup('missing');
    expect(useEditor.getState().currentGroup).toBe('Effects');
  });
  it('lays out each canvas independently and keeps module sizes independent of their children', () => {
    const doc = fixture();
    const before = layoutDocument(doc);
    doc.nodes.find((n) => n.id === 'Synth')!.metadata[KEY] = { position: [1000, 500] };
    doc.nodes.find((n) => n.id === 'gain')!.metadata[KEY] = { position: [9000, 9000] };
    const after = layoutDocument(doc);
    expect(after.get('Effects')).toEqual(before.get('Effects'));
    expect(after.get('Synth')!.width).toBe(320);
    expect(after.get('Synth')!.height).toBe(before.get('Synth')!.height);
    expect(defaultAddPosition(doc, 'empty')).toEqual([40, 40]);
    expect(defaultAddPosition(doc, 'root')[0]).toBeLessThan(9000);
    expect(toGraph(doc, new Map(), 'Effects').nodes.map((n) => n.id)).toEqual(['gain']);
  });

  it('stacks additions without covering a tall card or moving Master across the patch', () => {
    const doc = fixture();
    doc.nodes.push(node('master', 'master', 'root'));
    const masterX = layoutDocument(doc).get('master')!.x;
    for (let i = 0; i < 6; i++) {
      const next = node('input' + i, 'midi.input', 'root');
      next.metadata[KEY] = { position: defaultAddPosition(doc) };
      doc.nodes.push(next);
      const rects = layoutDocument(doc);
      const added = rects.get(next.id)!;
      expect(rects.get('master')!.x).toEqual(masterX);
      for (const other of doc.nodes.filter(n => n.parent === 'root' && n.id !== next.id)) {
        const r = rects.get(other.id)!;
        expect(added.x + added.width < r.x || r.y + r.height < added.y).toBe(true);
      }
    }
  });
});
