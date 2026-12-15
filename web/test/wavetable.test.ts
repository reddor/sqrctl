import { describe, it, expect } from 'vitest';
import { harmonicFrames, harmonicRecipe, waveform } from '../src/editor/wavetable';
import { builtins } from '../src/presets/builtins';
import { sliderRange } from '../src/editor/parameters';
import type { EngineNode, PortDescriptor } from '../src/editor/types';

describe('harmonic banks', () => {
  it('defaults to sine and keeps editing copies independent', () => {
    const original = harmonicFrames({});
    expect(original).toHaveLength(1); expect(original[0]).toHaveLength(32);
    expect(original[0][0]).toBe(32767);
    const copy = harmonicFrames({ frames: original }); copy[0][0] = 0;
    expect(original[0][0]).toBe(32767);
    const preview = waveform(original[0]);
    expect(preview[64]).toBeCloseTo(1); expect(preview[192]).toBeCloseTo(-1);
    expect(waveform(Array(32).fill(0)).every(v => v === 0)).toBe(true);
  });
  it('rejects malformed banks and normalizes signed previews without clipping', () => {
    for (const frames of [[], Array(9).fill(Array(32).fill(0)), [[1]], [Array(32).fill(.5)], [Array(32).fill(-32768)]])
      expect(() => harmonicFrames({ frames })).toThrow();
    for (const name of ['Sine', 'Saw', 'Odd', 'Organ']) {
      const frame = harmonicRecipe(name); frame[1] *= -1;
      expect(() => harmonicFrames({ frames: [frame] })).not.toThrow();
      expect(waveform(frame).every(v => Number.isFinite(v) && Math.abs(v) <= 1)).toBe(true);
    }
  });
  it('shares one complete 512-byte bank across the four wavetable showcase voices', () => {
    const showcase = ['sqrctl.spectral-drift', 'sqrctl.drawbar-glass', 'sqrctl.vowel-current', 'sqrctl.prism-pluck'];
    const presets = builtins.filter(p => showcase.includes(p.id) && p.tags.includes('wavetable'));
    expect(presets).toHaveLength(4);
    const banks = presets.map(p => harmonicFrames(p.graph.nodes.find(n => n.type === 'oscillator.wavetable')!.data));
    for (let i = 0; i < banks.length; i++) {
      expect(banks[i]).toEqual(banks[0]); expect(banks[i].flat().length * 2).toBe(512);
      expect(presets[i].requirements.nodeTypes).toHaveProperty('adsr.curved', 1);
      expect(JSON.parse(JSON.stringify(presets[i]))).toEqual(presets[i]);
    }
  });
  it('keeps every tagged wavetable voice editable, including custom song banks', () => {
    for (const p of builtins.filter(p => p.tags.includes('wavetable'))) {
      const tables = p.graph.nodes.filter(n => n.type === 'oscillator.wavetable');
      expect(tables.length, p.title).toBeGreaterThan(0);
      for (const n of tables) expect(harmonicFrames(n.data)).toEqual(n.data.frames);
    }
  });
  it('uses normalized position and bipolar envelope curve sliders', () => {
    const n = { type: 'oscillator.wavetable', metadata: {} } as EngineNode;
    expect(sliderRange(n, { id: 'position' } as PortDescriptor)).toMatchObject({ min: 0, max: 1 });
    n.type = 'adsr.curved';
    for (const id of ['attackCurve', 'decayCurve', 'releaseCurve']) expect(sliderRange(n, { id } as PortDescriptor)).toMatchObject({ min: -1, max: 1 });
  });
});
