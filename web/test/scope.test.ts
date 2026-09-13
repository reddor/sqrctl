import { describe, expect, it } from 'vitest';
import { estimatePeriod, scopeView } from '../src/editor/scope';
const rate = 12000;
const sine = (frequency: number, phase = 0, offset = 0) => Array.from({ length: 1024 }, (_, i) => Math.sin(i / rate * frequency * 2 * Math.PI + phase) * .7 + offset);
describe('connection scopes', () => {
  it('estimates signal period and stabilizes changing capture phase', () => {
    for (const frequency of [55, 110, 440, 997]) {
      const a = scopeView([sine(frequency, .4)], rate, true), b = scopeView([sine(frequency, 2.3)], rate, true);
      expect(a.frequency).not.toBeNull();
      expect(Math.abs(a.frequency! - frequency) / frequency).toBeLessThan(.01);
      const error = a.channels[0].reduce((sum, v, i) => sum + Math.abs(v - b.channels[0][i]), 0) / 256;
      expect(error).toBeLessThan(.025);
    }
  });
  it('keeps stereo phase and DC offset while locking a waveform', () => {
    const left = sine(220, .3, 2), right = left.map((v) => 4 - v);
    const view = scopeView([left, right], rate, true);
    expect(view.frequency).toBeCloseTo(220, 0);
    expect(view.channels[0].every((v, i) => Math.abs(v + view.channels[1][i] - 4) < 1e-8)).toBe(true);
    expect(view.channels[0][0]).toBeCloseTo(2, 1);
  });
  it('does not invent a frequency for silence, DC, ramps or noise', () => {
    let seed = 7;
    const noise = Array.from({ length: 1024 }, () => { seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0; return seed / 2 ** 32 - .5; });
    for (const values of [Array(1024).fill(0), Array(1024).fill(12), Array.from({ length: 1024 }, (_, i) => i / 1024), noise])
      expect(estimatePeriod(values, rate)).toBeNull();
    expect(scopeView([Array(1024).fill(.25)], rate, true).steady).toBe(true);
  });
  it('uses a bounded free-running window when stabilization is disabled', () => {
    const view = scopeView([sine(440)], rate, false, 20);
    expect(view.frequency).toBeNull(); expect(view.duration).toBe(20); expect(view.channels[0]).toHaveLength(256);
    expect(scopeView([], rate, true).channels).toEqual([]);
  });
});
