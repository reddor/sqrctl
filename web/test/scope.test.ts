import { describe, expect, it } from 'vitest';
import { estimatePeriod, MAX_SCOPE_AMPLITUDE, MIN_SCOPE_AMPLITUDE, scopeView, waveformPath, zoomScopeAmplitude } from '../src/editor/scope';
const rate = 12000;
const sine = (frequency: number, phase = 0, offset = 0) => Array.from({ length: 2048 }, (_, i) => Math.sin(i / rate * frequency * 2 * Math.PI + phase) * .7 + offset);
describe('connection scopes', () => {
  it('estimates signal period and stabilizes changing capture phase', () => {
    for (const milliseconds of [5, 20, 50, 100]) for (const frequency of [55, 110, 440, 997]) {
      const a = scopeView([sine(frequency, .4)], rate, true, milliseconds), b = scopeView([sine(frequency, 2.3)], rate, true, milliseconds);
      expect(a.duration).toBe(milliseconds);
      expect(a.frequency).not.toBeNull();
      expect(Math.abs(a.frequency! - frequency) / frequency).toBeLessThan(.01);
      const error = a.channels[0].reduce((sum, v, i) => sum + Math.abs(v - b.channels[0][i]), 0) / a.channels[0].length;
      expect(error).toBeLessThan(.025);
    }
  });
  it('shows more cycles at higher pitch and preserves full-rate amplitudes', () => {
    const crossings = (values: number[]) => values.filter((v, i) => i > 0 && values[i - 1] <= 0 && v > 0).length;
    for (const frequency of [110, 440]) {
      const view = scopeView([sine(frequency)], rate, true, 100);
      expect(Math.abs(crossings(view.channels[0]) - frequency / 10)).toBeLessThanOrEqual(1);
    }
    const samples = Array.from({ length: 7201 }, (_, i) => 1.7 * Math.sin(2 * Math.PI * i * 440 / 48000));
    const view = scopeView([samples.map(() => 0), samples], 48000, true, 100);
    expect(view.frequency).toBeCloseTo(440, 0);
    expect(Math.max(...view.channels[1])).toBeCloseTo(1.7, 2);
    expect(view.channels[0].every((v) => v === 0)).toBe(true);
    expect(view.channels[0]).toHaveLength(4801);
  });
  it('defaults to a +/-1 display scale and clips only out-of-range values', () => {
    const path = waveformPath([-2, -1, -.25, 0, .25, 1, 2]);
    const y = [...path.matchAll(/[ML][\d.]+ ([\d.]+)/g)].map((match) => Number(match[1]));
    expect(y).toEqual([200, 200, 132.5, 110, 87.5, 20, 20]);
    expect(scopeView([Array(400).fill(.2)], rate, true, 100).channels).toEqual([]);
    expect(scopeView([Array(400).fill(.2)], rate, true, 100).duration).toBe(100);
  });
  it('zooms quiet and loud waveforms around zero without changing their samples', () => {
    const samples = [-2, -.1, 0, .1, 2], original = [...samples];
    const y = (amplitude: number) => [...waveformPath(samples, amplitude).matchAll(/[ML][\d.]+ ([\d.]+)/g)].map(match => Number(match[1]));
    expect(y(.2)).toEqual([200, 155, 110, 65, 20]);
    expect(y(4)).toEqual([155, 112.25, 110, 107.75, 65]);
    expect(samples).toEqual(original);
    expect(zoomScopeAmplitude(1, -480)).toBe(.25);
    expect(zoomScopeAmplitude(.25, 960)).toBe(4);
    expect(zoomScopeAmplitude(1, 1)).toBeGreaterThan(1);
    expect(zoomScopeAmplitude(MIN_SCOPE_AMPLITUDE, -100)).toBe(MIN_SCOPE_AMPLITUDE);
    expect(zoomScopeAmplitude(MAX_SCOPE_AMPLITUDE, 100)).toBe(MAX_SCOPE_AMPLITUDE);
    expect(waveformPath([0], .2)).not.toContain('NaN');
  });
  it('keeps 5 ms windows accurate at browser and high sample rates', () => {
    for (const sampleRate of [44100, 48000, 192000]) {
      const samples = Array.from({ length: Math.ceil(sampleRate * .15) + 1 }, (_, i) => .2 * Math.sin(i / sampleRate * 1000 * 2 * Math.PI));
      const view = scopeView([samples], sampleRate, true, 5);
      expect(view.duration).toBe(5);
      expect(view.frequency).toBeCloseTo(1000, -1);
      expect(view.channels[0]).toHaveLength(Math.max(256, Math.ceil(sampleRate * .005) + 1));
      expect(Math.max(...view.channels[0])).toBeCloseTo(.2, 2);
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
