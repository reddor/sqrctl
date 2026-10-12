// A normalized difference estimate rejects noise and follows periodic signals.
// Downsample only pitch analysis; the displayed waveform and FFT keep full-rate samples.
export function estimatePeriod(samples: number[], sampleRate: number): number | null {
  const stride = Math.max(1, Math.ceil(sampleRate / 12000));
  if (stride > 1) {
    const reduced = Array.from({ length: Math.floor(samples.length / stride) }, (_, i) => {
      let sum = 0;
      for (let j = 0; j < stride; j++) sum += samples[i * stride + j];
      return sum / stride;
    });
    const period = estimatePeriod(reduced, sampleRate / stride);
    return period === null ? null : period * stride;
  }
  if (samples.length < 128 || !samples.every(Number.isFinite)) return null;
  const mean = samples.reduce((a, b) => a + b, 0) / samples.length;
  const energy = samples.reduce((sum, v) => sum + (v - mean) ** 2, 0) / samples.length;
  if (energy < 1e-10) return null;
  const max = Math.min(Math.floor(samples.length / 3), Math.floor(sampleRate / 35));
  const min = Math.max(2, Math.floor(sampleRate / 2500)), count = samples.length - max;
  const difference = new Float64Array(max + 1);
  let accumulated = 0;
  for (let lag = 1; lag <= max; lag++) {
    let sum = 0;
    for (let i = 0; i < count; i++) sum += (samples[i] - samples[i + lag]) ** 2;
    accumulated += sum;
    difference[lag] = accumulated ? sum * lag / accumulated : 1;
  }
  for (let lag = min; lag < max; lag++) {
    if (difference[lag] < .12 && difference[lag] <= difference[lag - 1] && difference[lag] < difference[lag + 1]) {
      const a = difference[lag - 1], b = difference[lag], c = difference[lag + 1];
      const shift = (a - c) / (2 * (a - 2 * b + c));
      return lag + Math.max(-.5, Math.min(.5, Number.isFinite(shift) ? shift : 0));
    }
  }
  return null;
}
export function scopeView(channels: number[][], sampleRate: number, stabilize: boolean, milliseconds = 50) {
  // Use the strongest channel for triggering, including right-only stereo signals.
  const data = channels.reduce((best, channel) => channel.reduce((sum, v) => sum + v * v, 0) > best.reduce((sum, v) => sum + v * v, 0) ? channel : best, [] as number[]);
  const size = Math.min(...channels.map((c) => c.length)), span = sampleRate * milliseconds / 1000;
  if (!data.length || !Number.isFinite(sampleRate) || sampleRate <= 0 || size < span + 1)
    return { channels: [] as number[][], frequency: null, duration: milliseconds, steady: false };
  const period = stabilize ? estimatePeriod(data, sampleRate) : null;
  const mean = data.reduce((a, b) => a + b, 0) / size;
  const trigger = (Math.min(...data) + Math.max(...data)) / 2;
  const steady = data.every((v) => Math.abs(v - mean) < Math.max(1e-5, Math.abs(mean) * 1e-5));
  let start = size - 1 - span;
  let locked = false;
  if (period) {
    // The midpoint is independent of how many partial cycles the capture contains.
    // Keep the original DC offset and the relative phase of the other channels.
    const earliest = Math.max(1, Math.floor(start - period * 1.5));
    for (let i = Math.floor(start); i >= earliest; i--)
      if (data[i - 1] <= trigger && data[i] > trigger) {
        start = i - 1 + (trigger - data[i - 1]) / (data[i] - data[i - 1]); locked = true; break;
      }
  }
  // Keep at least one point per input sample: a long window must not alias high pitches.
  const points = Math.max(256, Math.ceil(span) + 1);
  const wave = channels.map((values) => Array.from({ length: points }, (_, i) => {
    const x = Math.max(0, Math.min(size - 1, start + i / (points - 1) * span)), at = Math.floor(x), t = x - at;
    return values[at] * (1 - t) + values[Math.min(size - 1, at + 1)] * t;
  }));
  return { channels: wave, frequency: locked && period ? sampleRate / period : null, duration: span / sampleRate * 1000, steady };
}

export const MIN_SCOPE_AMPLITUDE = 0.0001, MAX_SCOPE_AMPLITUDE = 10000;
export function zoomScopeAmplitude(amplitude: number, deltaPixels: number) {
  // Pixel deltas keep trackpads smooth; 240 pixels doubles/halves the visible range.
  return Math.max(MIN_SCOPE_AMPLITUDE, Math.min(MAX_SCOPE_AMPLITUDE, amplitude * 2 ** (Math.max(-4800, Math.min(4800, deltaPixels)) / 240)));
}
export function waveformPath(samples: number[], amplitude = 1) {
  // Clip the display only. Meter readings and spectral analysis retain the actual level.
  return samples.map((v, i) => `${i ? 'L' : 'M'}${(80 + i / Math.max(1, samples.length - 1) * 496).toFixed(2)} ${(110 - Math.max(-1, Math.min(1, v / amplitude)) * 90).toFixed(2)}`).join(' ');
}
