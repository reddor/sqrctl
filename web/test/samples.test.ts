import { describe, expect, it, vi } from 'vitest';
import { assignSample, movePoint, regionOf, sampleIds, SampleSession, type Point } from '../src/editor/samples';
import type { Transport } from '../src/core/transport';

const a = { id: 'sha256:' + 'a'.repeat(64), frames: 40, rate: 48000, channels: 2, bytes: 320 };
const b = { ...a, id: 'sha256:' + 'b'.repeat(64), frames: 8, bytes: 64 };
const node = (asset: string) => ({ type: 'sample', data: { asset } });

describe('sampler editing', () => {
  it('keeps half-open loop and trim intervals valid even for one-frame sounds', () => {
    for (const frames of [1, 2, 10, 100000]) {
      let r = regionOf({}, frames);
      for (const n of [10, 1, 0, -22, frames * .51, frames, frames + 1]) {
        for (const key of ['loopStart', 'loopEnd', 'startFrame', 'endFrame'] as Point[]) {
          r = movePoint(r, key, n, frames);
          expect(Object.values(r).every(Number.isInteger)).toBe(true);
          expect(0 <= r.startFrame && r.startFrame <= r.loopStart && r.loopStart < r.loopEnd &&
            r.loopEnd <= r.endFrame && r.endFrame <= frames).toBe(true);
        }
      }
    }
  });

  it('keeps a custom loop when extending trims and follows edge-aligned loops', () => {
    const initial = regionOf({ startFrame: 4, loopEnd: 15, endFrame: 20 }, 30);
    expect(movePoint(initial, 'endFrame', 30, 30).loopEnd).toBe(15);
    expect(movePoint(initial, 'startFrame', 2, 30).loopStart).toBe(2);
    expect(initial.startFrame).toBe(4);
  });

  it('preserves edits on relink and resets only region boundaries on replacement', () => {
    const settings = { mode: 'loop', gain: 1.3, rootNote: 47, tuneCents: -10 };
    const loaded = { ...settings, asset: a.id, startFrame: 10, loopStart: 20, loopEnd: 26, endFrame: 30 };
    expect(assignSample(loaded, a)).toEqual(loaded);
    expect(assignSample(loaded, b)).toEqual({ ...settings, asset: b.id, ...regionOf({}, 8) });
    expect([...sampleIds([node(a.id), node(a.id), node('legacy'), { type: 'other', data: { asset: b.id } }])]).toEqual([a.id]);
  });

  it('can evict unused PCM and restore it from session files when IndexedDB is unavailable', async () => {
    const releaseSample = vi.fn(async () => true);
    const importSample = vi.fn().mockResolvedValueOnce(a).mockResolvedValueOnce(b);
    const restoreSample = vi.fn(async () => a);
    const session = new SampleSession({ kind: 'local-engine', releaseSample, importSample, restoreSample } as unknown as Transport, () => {});
    const file = new File([], 'a.wav');
    await session.import(file, []);
    await session.import(new File([], 'b.wav'), []);
    expect(releaseSample).toHaveBeenCalledWith(a.id);
    await session.restore([node(a.id), node(a.id)]);
    expect(restoreSample).toHaveBeenCalledTimes(1);
    expect(restoreSample).toHaveBeenCalledWith(file);
    expect(importSample).toHaveBeenCalledTimes(2);
    await expect(session.restore([node('sha256:' + 'c'.repeat(64))])).rejects.toThrow('Missing sample');
  });
});
