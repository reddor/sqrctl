// A normalized difference estimate rejects noise and follows periodic signals.
// Analysis uses the bounded, low-rate scope capture, never the audio stream.
export function estimatePeriod(samples: number[], sampleRate: number): number | null {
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
  const data = channels[0] ?? [], size = data.length;
  if (!size) return { channels: [] as number[][], frequency: null, duration: 0, steady: false };
  const period = stabilize ? estimatePeriod(data, sampleRate) : null;
  const mean = data.reduce((a, b) => a + b, 0) / size;
  const trigger = (Math.min(...data) + Math.max(...data)) / 2;
  const steady = data.every((v) => Math.abs(v - mean) < Math.max(1e-5, Math.abs(mean) * 1e-5));
  let span = Math.min(size - 1, period ? period * 2 : sampleRate * milliseconds / 1000), start = size - 1 - span;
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
  const wave = channels.map((values) => Array.from({ length: 256 }, (_, i) => {
    const x = Math.max(0, Math.min(size - 1, start + i / 255 * span)), at = Math.floor(x), t = x - at;
    return values[at] * (1 - t) + values[Math.min(size - 1, at + 1)] * t;
  }));
  return { channels: wave, frequency: locked && period ? sampleRate / period : null, duration: span / sampleRate * 1000, steady };
}
