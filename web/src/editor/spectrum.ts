// Hann-windowed, single-sided amplitude spectrum. A full-scale bin-centered sine
// reads 0 dBFS. Window gain is compensated; signal levels are never normalized.
export function frequencySpectrum(channels: number[][], sampleRate: number) {
  const length = Math.min(...channels.map((channel) => channel.length));
  if (!channels.length || length < 256 || !Number.isFinite(sampleRate) || sampleRate <= 0)
    return { channels: [] as number[][], binHz: 0, size: 0, maxHz: 0 };
  const size = 2 ** Math.floor(Math.log2(Math.min(length, 32768)));
  const window = Array.from({ length: size }, (_, i) => .5 - .5 * Math.cos(2 * Math.PI * i / size));
  const gain = window.reduce((sum, value) => sum + value, 0);
  const spectra = channels.slice(0, 2).map((samples) => {
    const real = Float64Array.from(window, (w, i) => w * (Number.isFinite(samples[samples.length - size + i]) ? samples[samples.length - size + i] : 0));
    const imaginary = new Float64Array(size);
    for (let i = 1, j = 0; i < size; i++) {
      let bit = size >> 1;
      for (; j & bit; bit >>= 1) j ^= bit;
      j ^= bit;
      if (i < j) [real[i], real[j]] = [real[j], real[i]];
    }
    for (let width = 2; width <= size; width *= 2) {
      const angle = -2 * Math.PI / width, wr = Math.cos(angle), wi = Math.sin(angle);
      for (let start = 0; start < size; start += width) {
        let pr = 1, pi = 0;
        for (let j = 0; j < width / 2; j++) {
          const a = start + j, b = a + width / 2;
          const br = real[b] * pr - imaginary[b] * pi, bi = real[b] * pi + imaginary[b] * pr;
          real[b] = real[a] - br; imaginary[b] = imaginary[a] - bi;
          real[a] += br; imaginary[a] += bi;
          [pr, pi] = [pr * wr - pi * wi, pr * wi + pi * wr];
        }
      }
    }
    return Array.from({ length: size / 2 + 1 }, (_, i) => {
      const amplitude = Math.hypot(real[i], imaginary[i]) * (i === 0 || i === size / 2 ? 1 : 2) / gain;
      return Math.max(-96, 20 * Math.log10(Math.max(amplitude, 1e-12)));
    });
  });
  return { channels: spectra, size, binHz: sampleRate / size, maxHz: Math.min(20000, sampleRate / 2) };
}

export const spectrumX = (hz: number, maxHz: number) => 48 + Math.log(hz / 20) / Math.log(maxHz / 20) * 528;
export function spectrumPath(bins: number[], binHz: number, maxHz: number) {
  // Peak-preserving log buckets keep narrow harmonics visible at the panel's width.
  return Array.from({ length: 529 }, (_, i) => {
    const lo = 20 * (maxHz / 20) ** (i / 528), hi = 20 * (maxHz / 20) ** ((i + 1) / 528);
    let db = -96;
    for (let b = Math.max(1, Math.floor(lo / binHz)); b <= Math.min(bins.length - 1, Math.ceil(hi / binHz)); b++) db = Math.max(db, bins[b]);
    return `${i ? 'L' : 'M'}${48 + i} ${(20 - Math.max(-96, Math.min(0, db)) / 96 * 180).toFixed(2)}`;
  }).join(' ');
}
