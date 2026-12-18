import { memo, useEffect, useRef, useState } from 'react';
import { useEditor } from '../editor/store';
import type { ArrangementClip, MusicalPattern } from '../editor/sequencing';
import type { SampleFile } from '../editor/samples';
import { decodeSample } from './useSamplePreview';

// Serialize thumbnail decodes on restore. Retain at most 32 KiB of peaks per
// source, independent of how many placements, repeats and slots reference it.
const previews = new WeakMap<SampleFile, Promise<Int8Array>>();
let pending = Promise.resolve();
function peaks(sample: SampleFile) {
  let result = previews.get(sample);
  if (!result) {
    result = pending.then(async () => {
      const buffer = await decodeSample(sample);
      const n = Math.min(8192, sample.frames), bins = new Int8Array(n * 4);
      for (let ch = 0; ch < sample.channels; ch++) {
        const data = buffer.getChannelData(ch);
        for (let i = 0; i < n; i++) {
          const end = Math.floor((i + 1) * sample.frames / n);
          let low = 0, high = 0;
          for (let f = Math.floor(i * sample.frames / n); f < end; f++) {
            low = Math.min(low, data[f]);
            high = Math.max(high, data[f]);
          }
          const index = (i + n) * 2;
          bins[index] = Math.min(bins[index], Math.max(-1, low) * 127);
          bins[index + 1] = Math.max(bins[index + 1], Math.min(1, high) * 127);
        }
      }
      // Segment tree for min/max over arbitrary source intervals. Even a
      // zoomed-out loop with thousands of repeats costs O(log n) per pixel.
      for (let i = n - 1; i > 0; --i) {
        bins[2 * i] = Math.min(bins[4 * i], bins[4 * i + 2]);
        bins[2 * i + 1] = Math.max(bins[4 * i + 1], bins[4 * i + 3]);
      }
      return bins;
    });
    previews.set(sample, result);
    pending = result.then(() => {}, () => {});
  }
  return result;
}

function paint(canvas: HTMLCanvasElement, data: Int8Array, sample: SampleFile, p: MusicalPattern, clip?: ArrangementClip) {
  const width = canvas.width = Math.min(4096, Math.ceil(canvas.clientWidth * devicePixelRatio));
  const mid = (canvas.height = 48) / 2;
  const ctx = canvas.getContext('2d');
  if (!ctx || !width) return;
  const n = data.length / 4, scale = n / sample.frames;
  const start = (p.startFrame ?? 0) * scale, end = (p.endFrame ?? sample.frames) * scale;
  const offset = (clip?.offset ?? 0) / p.length, length = (clip?.length ?? p.length) / p.length;
  const step = length / width;
  const loop = clip?.loop !== false;
  let low = 0, high = 0;
  const add = (i: number) => {
    low = Math.min(low, data[i * 2]);
    high = Math.max(high, data[i * 2 + 1]);
  };
  const range = (from: number, to: number) => {
    let l = n + Math.floor(start + (end - start) * from);
    let r = n + Math.min(n, Math.ceil(start + (end - start) * to));
    while (l < r) {
      if (l & 1) add(l++);
      if (r & 1) add(--r);
      l >>= 1; r >>= 1;
    }
  };
  for (let x = 0; x < width; ++x) {
    const at = offset + step * x;
    if (!loop && at >= 1) break;
    const phase = at % 1;
    low = high = 0;
    if (loop && step >= 1) range(0, 1);
    else {
      range(phase, Math.min(1, phase + step));
      if (loop && phase + step > 1) range(0, phase + step - 1);
    }
    ctx.fillStyle = '#72d9c2';
    ctx.fillRect(x, mid - high * mid / 127, 1, Math.max(2, (high - low) * mid / 127));
    if (loop && step < .08 && at >= 1 && phase < step) {
      ctx.fillStyle = '#b7eee899';
      ctx.fillRect(x, 0, 1, mid * 2);
    }
  }
}

export const WavePreview = memo(function WavePreview({ pattern, clip }: { pattern: MusicalPattern; clip?: ArrangementClip }) {
  const sample = useEditor(s => s.samples.get(pattern.asset ?? ''));
  const canvas = useRef<HTMLCanvasElement>(null);
  const [failed, setFailed] = useState<SampleFile>();
  useEffect(() => {
    const element = canvas.current;
    if (!element || !sample) return;
    let disposed = false;
    const observer = new ResizeObserver(draw);
    let data: Int8Array;
    function draw() { if (element && data && sample) paint(element, data, sample, pattern, clip); }
    void peaks(sample).then(bins => {
      if (disposed) return;
      data = bins;
      observer.observe(element);
    }, () => { if (!disposed) setFailed(sample); });
    return () => { disposed = true; observer.disconnect(); };
  }, [sample, pattern, clip]);
  if (!sample || failed === sample) return <small className="wave-unavailable">No preview</small>;
  return <canvas className="wave-thumbnail" ref={canvas} aria-label={pattern.name + ' waveform'} />;
});
