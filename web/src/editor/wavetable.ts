export const sineFrame = () => Array.from({ length: 32 }, (_, i) => i ? 0 : 32767);

export function harmonicFrames(data: Record<string, unknown>): number[][] {
  const frames = data.frames;
  if (frames === undefined) return [sineFrame()];
  if (!Array.isArray(frames) || frames.length < 1 || frames.length > 8 || frames.some(frame =>
    !Array.isArray(frame) || frame.length !== 32 || frame.some(n => !Number.isInteger(n) || Math.abs(n) > 32767)))
    throw new Error('Use 1–8 frames, each with 32 integer harmonics between −32767 and 32767.');
  return frames.map(frame => [...frame as number[]]);
}

export function waveform(frame: number[], count = 257): number[] {
  const scale = Math.max(1, frame.reduce((sum, n) => sum + Math.abs(n), 0));
  return Array.from({ length: count }, (_, i) => frame.reduce((sum, n, h) =>
    sum + n * Math.sin(2 * Math.PI * (h + 1) * i / (count - 1)), 0) / scale);
}

export function harmonicRecipe(name: string): number[] {
  return Array.from({ length: 32 }, (_, i) => {
    const h = i + 1;
    const value = name === 'Saw' ? 1 / h : name === 'Odd' ? h % 2 ? 1 / h : 0
      : name === 'Organ' ? [1, .55, 0, .3, 0, 0, 0, .15][i] ?? 0 : i ? 0 : 1;
    return Math.round(value * 32767);
  });
}
