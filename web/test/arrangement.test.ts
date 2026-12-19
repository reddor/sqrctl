import { describe, expect, it } from 'vitest';
import { bankFor, deleteClipSelection, editPatternOperations, placeClipSelection, type ClipSelection, type PatternBank } from '../src/editor/sequencing';
import { fitTimeline, nextClipGap, timelineZoom, zoomTimelineAt } from '../src/editor/timeline';
import type { EngineDocument, Operation } from '../src/editor/types';
import { lane } from './lane';

describe('Placement and navigation', () => {
  it('finds the first gap that fits the full pattern and respects snap', () => {
    const clips = [10, 0].map(beat => ({ id: String(beat), pattern: 'a', beat, length: 4.25 }));
    expect(nextClipGap(clips, 0, 5, 1)).toBe(5);
    expect(nextClipGap(clips, 0, 5.5, 1)).toBe(15);
    expect(nextClipGap(clips, 0, 5.5, 0)).toBe(4.25);
    expect(nextClipGap(clips, 6.1, 2, .25)).toBe(6.25);
    expect(nextClipGap(clips, 22.25, 2, 4)).toBe(24);
    expect(clips.map(c => c.beat)).toEqual([10, 0]);
  });
  it('fits the compact lane gutter and preserves the beat under the pointer', () => {
    expect(fitTimeline(32, 390)).toBe((390 - 104) / 32);
    expect(zoomTimelineAt(24, 48, 120, 200, 104)).toBe(336);
  });
});
function fixture() {
  const a = lane('a'), b = lane('b'), c = lane('c'), motion = lane('motion', 'automation');
  for (const node of [a, b, motion]) {
    const bank = bankFor(node);
    node.data = { ...bank, clips: [0, 4].map((beat, i) => ({ id: `clip-${i}`, pattern: bank.patterns[0].id, beat, length: 4 })) };
  }
  const doc: EngineDocument = { format: 1, revision: '1', nextId: '1', data: {}, nodes: [a, b, c, motion], connections: [] };
  const selection: ClipSelection[] = [{ nodeId: 'a', clipId: 'clip-0' }, { nodeId: 'a', clipId: 'clip-1' }, { nodeId: 'b', clipId: 'clip-0' }];
  return { doc, a, b, c, motion, selection };
}
function bank(operations: Operation[], id: string): PatternBank {
  const operation = operations.find(op => op.op === 'node.data' && op.id === id);
  if (operation?.op !== 'node.data') throw Error('Missing node data');
  return operation.data as PatternBank;
}

describe('arrangement selection', () => {
  it('moves multi-lane selections in the displayed order of inherited names', () => {
    const { doc, a, b, c, selection } = fixture();
    for (const [node, number] of [[a, 2], [b, 1], [c, 10]] as const) {
      node.name = '';
      node.parent = 'group-' + number;
      doc.nodes.push({ ...lane(node.parent), type: 'group', name: 'Instrument ' + number });
    }
    // Visible order is b, a, c. Shift b and a down one lane.
    const moved = placeClipSelection(doc, selection, selection[2], a.id, 12, true);
    expect(moved.selection.map(s => s.nodeId)).toEqual([c.id, c.id, a.id]);
  });
  it('moves adjacent clips as a group through their old positions without mutating the document', () => {
    const { doc, selection } = fixture(), before = structuredClone(doc);
    const result = placeClipSelection(doc, selection.slice(0, 2), selection[0], 'a', 2);
    expect(bank(result.operations, 'a').clips.map(c => c.beat)).toEqual([2, 6]);
    expect(result.selection).toEqual(selection.slice(0, 2));
    expect(doc).toEqual(before);
  });
  it('rejects an entire multi-lane move on a collision or invalid end', () => {
    const { doc, selection } = fixture(), before = structuredClone(doc);
    expect(() => placeClipSelection(doc, selection, selection[0], 'a', 2)).toThrow(/overlap/);
    expect(() => placeClipSelection(doc, selection, selection[0], 'a', 1e6)).toThrow(/valid/);
    expect(doc).toEqual(before);
  });
  it('copies across lanes preserving relative positions, clip properties, and source clips', () => {
    const { doc, a, selection } = fixture();
    bankFor(a).clips[0].offset = 1; bankFor(a).clips[0].transpose = 12;
    const result = placeClipSelection(doc, selection, selection[0], 'b', 12, true);
    expect(bank(result.operations, 'b').clips.map(c => c.beat)).toEqual([0, 4, 12, 16]);
    expect(bank(result.operations, 'c').clips.map(c => c.beat)).toEqual([12]);
    expect(bank(result.operations, 'b').clips[2]).toMatchObject({ offset: 1, transpose: 12 });
    expect(result.selection.every(s => !selection.some(old => old.nodeId === s.nodeId && old.clipId === s.clipId))).toBe(true);
    expect(bankFor(a).clips.map(c => c.beat)).toEqual([0, 4]);
  });
  it('clamps movement at zero for the entire group and rejects incompatible lane shifts', () => {
    const { doc, selection } = fixture();
    const result = placeClipSelection(doc, selection.slice(0, 2), selection[1], 'a', 0);
    expect(bank(result.operations, 'a').clips.map(c => c.beat)).toEqual([0, 4]);
    expect(() => placeClipSelection(doc, selection, selection[0], 'c', 12)).toThrow(/same type/);
  });
  it('enforces the clip limit and deletes across lanes in a single transaction', () => {
    const { doc, a, selection } = fixture(), pattern = bankFor(a).patterns[0].id;
    a.data.clips = Array.from({ length: 256 }, (_, i) => ({ id: `clip-${i}`, pattern, beat: i * 4, length: 4 }));
    expect(() => placeClipSelection(doc, selection.slice(0, 2), selection[0], 'a', 1024, true)).toThrow(/256/);
    const operations = deleteClipSelection(doc, selection);
    expect(bank(operations, 'a').clips).toHaveLength(254);
    expect(bank(operations, 'b').clips.map(c => c.id)).toEqual(['clip-1']);
    expect(bankFor(a).clips).toHaveLength(256);
  });
  it('updates shared automation patterns and resizes the entire bank consistently', () => {
    const { motion } = fixture(), old = structuredClone(motion.data), source = bankFor(motion).patterns[0];
    motion.data.patterns = [source, { ...source, id: 'other' }];
    const edited = bank(editPatternOperations(motion, { ...source, points: [{ beat: 0, values: [.3, .7] }] }), motion.id);
    expect(edited.patterns[0].points).toEqual([{ beat: 0, values: [.3, .7] }]);
    expect(edited.patterns[1].points![0].values).toEqual([0, 0]);
    expect(edited.idle).toEqual([0, 0]);
    expect(edited.clips).toEqual(old.clips);
    expect(source.points![0].values).toEqual([0]);
  });
});

describe('timeline zoom', () => {
  it('can show a million-beat track and zoom farther out on a small viewport', () => {
    const fit = (600 - 150) / 1e6;
    expect(timelineZoom(fit, 1e6, 600)).toBe(fit);
    expect(timelineZoom(fit / 2, 1e6, 600)).toBe(fit / 2);
    expect(timelineZoom(0, 1e6, 600)).toBeGreaterThan(0);
    expect(timelineZoom(Infinity, 1e6, 600) * 1e6).toBeLessThanOrEqual(8e6);
  });
  it('keeps the beat under the cursor when changing scale', () => {
    const zoom = 24, next = 36, scroll = 640, cursor = 400;
    const after = zoomTimelineAt(zoom, next, scroll, cursor);
    expect((after + cursor - 150) / next).toBe((scroll + cursor - 150) / zoom);
    expect(zoomTimelineAt(24, .01, 0, 400)).toBe(0);
  });
});
