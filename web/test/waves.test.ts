import { describe, expect, it } from 'vitest';
import { bankFor, dropSlotOperations, initialBank, sceneActions, trimClip, type PatternBank } from '../src/editor/sequencing';
import { sampleIds } from '../src/editor/samples';
import type { EngineDocument, EngineNode } from '../src/editor/types';
import { editWave, splitWave, waveImport, waveTempo } from '../src/editor/waves';

const info = { id: 'sha256:' + 'b'.repeat(64), frames: 96000, rate: 48000, channels: 2, bytes: 768000 };
const source = { info, name: 'Glass Bell.WAV', tempo: 90 };
const empty = (): EngineDocument => ({ format: 1, revision: '1', nextId: '1', data: {}, nodes: [], connections: [] });
const lane = (id: string, data = initialBank('sequencer.wave')): EngineNode => ({
  id, type: 'sequencer.wave', data, parameters: {}, parent: 'root', name: id, incarnation: '1', metadata: {},
});
function fixture() {
  const doc = empty();
  const a = lane('a'), b = lane('b');
  doc.nodes.push(a, b);
  const { operations: [op] } = waveImport(doc, new Map(), { nodeId: a.id, beat: 1 }, source);
  if (op.op !== 'node.data') throw new Error('Expected bank edit');
  a.data = op.data;
  const bank = bankFor(a);
  return { doc, bank, pattern: bank.patterns[0], clip: bank.clips[0] };
}

describe('Wave clips', () => {
  it('creates a routed stereo lane and a shared Live pattern in one edit', () => {
    const { operations, selection } = waveImport(empty(), new Map(), { beat: 8 }, source);
    expect(operations).toMatchObject([
      { op: 'node.create', id: selection.nodeId, type: 'sequencer.wave', name: 'Glass Bell', data: {
        patterns: [{ asset: info.id, length: 3, startFrame: 0, endFrame: 96000, loop: true }],
        slots: [selection.patternId], clips: [{ beat: 8, length: 3, pattern: selection.patternId }] } },
      { op: 'node.create', type: 'mixer.channel', data: { target: 'mixer-sum' } },
      { op: 'connect', from: selection.nodeId, output: 'out', input: 'in' },
    ]);
    expect(waveTempo(empty())).toBe(120);
  });

  it('preserves occupied patterns when replacing Live slots and retains unplaced dependencies', () => {
    const { doc, bank, pattern } = fixture();
    const [op] = waveImport(doc, new Map(), { nodeId: 'a', slot: 0 }, source).operations;
    if (op.op !== 'node.data') throw new Error('Expected bank edit');
    expect(op.data.patterns).toHaveLength(2);
    expect(op.data.slots).not.toEqual(bank.slots);
    expect(op.data.clips).toEqual(bank.clips);
    const copied = dropSlotOperations(doc, { nodeId: 'a', patternId: pattern.id }, 'b', 2, true)[1];
    if (copied.op !== 'node.data') throw new Error('Expected copied bank');
    expect(copied.data.clips).toEqual([]);
    const unplaced = lane('b', copied.data as PatternBank);
    expect(sampleIds([unplaced])).toEqual(new Set([info.id]));
    expect(sceneActions([unplaced], 2)[0].loop).toBe(true);
    expect(() => waveImport(doc, new Map(), { nodeId: 'a', beat: 2 }, source)).toThrow(/overlap/);
    expect(bank.patterns).toHaveLength(1);
  });

  it('keeps phase through a looped split and preserves placement edges when retiming the source', () => {
    const { bank, pattern, clip } = fixture();
    const extended = trimClip(clip, 'end', 10, 1, pattern.length, []);
    const trimmed = trimClip(extended, 'start', 2, 1, pattern.length, []);
    const split = splitWave({ ...bank, clips: [trimmed] }, trimmed, 6);
    expect(split.clips).toMatchObject([{ beat: 2, length: 4, offset: 1 }, { beat: 6, length: 4, offset: 2 }]);
    const edit = editWave(split, { ...pattern, length: 1.5, startFrame: 8000, endFrame: 92000 });
    expect(edit.clips).toMatchObject([{ beat: 2, length: 4, offset: .5 }, { beat: 6, length: 4, offset: 1 }]);
    expect(edit.patterns[0].asset).toBe(info.id);
    expect(() => splitWave(bank, { ...extended, loop: false }, 6)).toThrow(/one-shot/);
    expect(() => editWave(bank, { ...pattern, length: 0 })).toThrow(/positive/);
  });
});
