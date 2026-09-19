import { describe, expect, it } from 'vitest';
import { frequencySpectrum } from '../src/editor/spectrum';

describe('connection FFT spectrum', () => {
  const rate = 48000, size = 4096, bin = 128;
  const sine = (amplitude: number, frequency = bin * rate / size) => Array.from({ length: size }, (_, i) => amplitude * Math.sin(2 * Math.PI * frequency * i / rate));
  it('keeps absolute dBFS levels and independent stereo channels', () => {
    const spectrum = frequencySpectrum([sine(1), sine(.1)], rate);
    expect(spectrum.binHz).toBe(rate / size);
    expect(spectrum.channels[0][bin]).toBeCloseTo(0, 6);
    expect(spectrum.channels[1][bin]).toBeCloseTo(-20, 6);
    expect(frequencySpectrum([sine(2)], rate).channels[0][bin]).toBeCloseTo(20 * Math.log10(2), 6);
  });
  it('resolves high frequencies without folding them into the old 6 kHz bandwidth', () => {
    const spectrum = frequencySpectrum([sine(.5, 15000)], rate);
    const peak = spectrum.channels[0].indexOf(Math.max(...spectrum.channels[0]));
    expect(peak * spectrum.binHz).toBe(15000);
    expect(spectrum.maxHz).toBe(20000);
  });
  it('handles silence, DC, partial captures and different sample rates', () => {
    expect(frequencySpectrum([], rate).channels).toEqual([]);
    expect(frequencySpectrum([Array(200).fill(0)], rate).channels).toEqual([]);
    expect(frequencySpectrum([Array(size).fill(0)], rate).channels[0].every((v) => v === -96)).toBe(true);
    expect(frequencySpectrum([Array(size).fill(.5)], rate).channels[0][0]).toBeCloseTo(20 * Math.log10(.5), 6);
    expect(frequencySpectrum([Array(1000).fill(0)], 8000).maxHz).toBe(4000);
    expect(frequencySpectrum([Array(1000).fill(0)], 8000).size).toBe(512);
  });
});
