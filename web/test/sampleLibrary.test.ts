import { describe, expect, it, vi } from 'vitest';
import { inspectWav } from '../src/editor/wavIndex';
import { SampleSession } from '../src/editor/samples';
import { catalogRows, materialize, searchRows, serverSound, suggestTags, type Sound } from '../src/editor/sampleCatalog';
import type { Transport } from '../src/core/transport';

// The same canonical vector and odd-length metadata chunk as tests/sample_cases.hpp.
const id = 'sha256:e4e8e75bedc3108f8c2f1b461043fe7597fa37ae174d191254abd5032926a085';
function wav(bits: number) {
  const values = [.5, -1, -0, .25], stride = bits / 8;
  const bytes = new ArrayBuffer(54 + values.length * stride), view = new DataView(bytes);
  const u32 = (i: number, x: number) => view.setUint32(i, x, true);
  const u16 = (i: number, x: number) => view.setUint16(i, x, true);
  u32(0, 0x46464952); u32(4, bytes.byteLength - 8); u32(8, 0x45564157);
  u32(12, 0x4b4e554a); u32(16, 1); u16(20, 42);
  u32(22, 0x20746d66); u32(26, 16); u16(30, bits === 32 ? 3 : 1);
  u16(32, 2); u32(34, 24000); u32(38, 48000 * stride); u16(42, stride * 2); u16(44, bits);
  u32(46, 0x61746164); u32(50, stride * values.length);
  values.forEach((v, i) => {
    const n = 54 + i * stride;
    if (bits === 32) view.setFloat32(n, v, true);
    else if (bits === 16) u16(n, v * 32768);
    else if (bits === 24) {
      u16(n, v * 8388608);
      view.setInt8(n + 2, v * 128);
    } else view.setUint8(n, 128 + v * 128);
  });
  return new File([bytes], 'test.wav');
}

describe('sample catalog', () => {
  it('matches the engine digest for PCM16, PCM24 and float, independent of paths and metadata', async () => {
    for (const bits of [16, 24, 32]) {
      const file = wav(bits);
      const meta = await inspectWav(file, 'Old/' + file.name);
      expect(meta).toMatchObject({ id, frames: 2, channels: 2, rate: 24000 });
      await expect(inspectWav(new File([file.slice(0, -1)], file.name), file.name)).rejects.toThrow();
    }
    await expect(inspectWav(wav(8), 'invalid.wav')).rejects.toThrow();
    const data = await wav(32).arrayBuffer();
    new DataView(data).setFloat32(54, NaN, true);
    await expect(inspectWav(new File([data], 'nan.wav'), 'nan.wav')).rejects.toThrow();
  });
  it('uses explicit hints and keeps unknown sounds unclassified', () => {
    expect(suggestTags('Drums/ClosedHiHat03.wav')).toEqual(['Hat']);
    expect(suggestTags('Kick/Bass Drum_808.wav')).toEqual(['Kick']);
    expect(suggestTags('Pack/vox_loop_125_bpm_F#min.WAV')).toEqual(['Vocal', 'Loop', '125 BPM', 'F# min']);
    expect(suggestTags('One-Shots/Piano_C4.wav')).toEqual(['Keys', 'One-shot', 'C4']);
    expect(suggestTags('Pack 123/Recording_42.wav')).toEqual([]);
  });
  it('finds aliases, filters favorites, and keeps manual tags across renamed and duplicate files', async () => {
    const file = wav(24), meta = await inspectWav(file, 'A/kick.wav');
    const sounds: Sound[] = [{ ...meta, collection: 'A' },
      { ...meta, path: 'B/snare.wav', collection: 'B', load: async () => file }];
    const edits = { [id]: { tags: ['Late'], favorite: true } };
    const rows = catalogRows(sounds, edits, '');
    expect(rows).toHaveLength(1);
    expect(searchRows(rows, 'snare late', 'Late', true)).toEqual(rows);
    expect(searchRows(rows, 'b', 'Kick', true)).toEqual([]);
    expect(catalogRows(sounds, edits, 'B')[0].tags).toEqual(['Late']);
    expect(await materialize(rows[0])).toBe(file);
  });
  it('rejects changed source content before committing a node and drops unused PCM', async () => {
    const file = wav(16), meta = await inspectWav(file, 'changed.wav');
    const releaseSample = vi.fn(async () => true);
    const session = new SampleSession({ importSample: async () => ({ ...meta, id: 'other' }), releaseSample } as unknown as Transport, vi.fn());
    const chosen = await materialize({ ...meta, collection: 'Pack', load: async () => file });
    await expect(session.import(chosen, [])).rejects.toThrow(/changed/);
    expect(releaseSample).toHaveBeenCalledWith('other');
  });
  it('cancels server downloads and rejects malformed chunks', async () => {
    const meta = await inspectWav(wav(16), 'drums/beat.wav');
    const read = vi.fn();
    const row = serverSound({ ...meta, generation: 1, index: 2 }, async <T>() => {
      read();
      return { hex: 'bad' } as T;
    });
    const cancel = new AbortController();
    cancel.abort();
    await expect(row.load!(cancel.signal)).rejects.toThrow();
    expect(read).not.toHaveBeenCalled();
    await expect(row.load!()).rejects.toThrow(/Invalid WAV/);
  });
});
