import { useEffect, useRef, useState, type PointerEvent, type RefObject } from 'react';
import { clamp, movePoint, type Point, type Region } from '../editor/samples';

const labels: Record<Point, string> = { startFrame: 'Start', endFrame: 'End', loopStart: 'Loop start', loopEnd: 'Loop end' };

export function drawSample(canvas: HTMLCanvasElement, buffer: AudioBuffer, from: number, span: number) {
  const scale = window.devicePixelRatio || 1;
  const w = canvas.width = Math.round(canvas.clientWidth * scale);
  const h = canvas.height = Math.round(canvas.clientHeight * scale);
  const ctx = canvas.getContext('2d');
  if (!ctx || !w || !h) return;
  const lane = h / buffer.numberOfChannels;
  for (let channel = 0; channel < buffer.numberOfChannels; channel++) {
    const data = buffer.getChannelData(channel);
    const mid = lane * (channel + .5);
    ctx.fillStyle = '#384554';
    ctx.fillRect(0, mid, w, scale);
    ctx.fillStyle = channel ? '#84baff' : '#6ad5b2';
    // Min/max per physical pixel preserves short transients at every zoom.
    for (let x = 0; x < w; x++) {
      const first = from + Math.floor(x * span / w), end = from + Math.floor((x + 1) * span / w);
      let low = data[first], high = low;
      for (let i = first + 1; i < end; i++) {
        low = Math.min(low, data[i]);
        high = Math.max(high, data[i]);
      }
      const top = mid - clamp(high, -1, 1) * lane * .46;
      const bottom = mid - clamp(low, -1, 1) * lane * .46;
      ctx.fillRect(x, top, 1, Math.max(scale, bottom - top));
    }
  }
}

interface Props {
  buffer: AudioBuffer;
  region: Region;
  loop: boolean;
  cursor: RefObject<HTMLDivElement>;
  onDraft: (draft: Region | null) => void;
  onCommit: (region: Region) => void;
}

export function SampleWaveform({ buffer, region, loop, cursor, onDraft, onCommit }: Props) {
  const { length: frames, sampleRate: rate } = buffer;
  const canvas = useRef<HTMLCanvasElement>(null);
  const drag = useRef<{ key: Point; initial: Region; x: number; pointer: number }>();
  const [{ from, span }, setView] = useState({ from: 0, span: frames });
  const percent = (n: number) => clamp((n - from) / span * 100, 0, 100);
  const position = (n: number) => percent(n) + '%';
  const points: Point[] = loop ? ['startFrame', 'endFrame', 'loopStart', 'loopEnd'] : ['startFrame', 'endFrame'];
  const zoom = (width: number, center = from + span / 2) => {
    const size = clamp(Math.round(width), Math.min(frames, 16), frames);
    setView({ from: clamp(Math.round(center - size / 2), 0, frames - size), span: size });
  };
  useEffect(() => {
    const target = canvas.current!;
    const observer = new ResizeObserver(() => drawSample(target, buffer, from, span));
    observer.observe(target);
    return () => observer.disconnect();
  }, [buffer, from, span]);

  const dragged = (event: PointerEvent) => {
    const d = drag.current;
    if (!d || d.pointer !== event.pointerId) return;
    const frame = d.initial[d.key] + (event.clientX - d.x) / canvas.current!.getBoundingClientRect().width * span;
    return movePoint(d.initial, d.key, clamp(frame, from, from + span), frames);
  };

  return <div className="sample-visual">
    <div className="sample-display" onDoubleClick={e => {
      if ((e.target as Element).closest('button')) return;
      const box = canvas.current!.getBoundingClientRect();
      zoom(span / 2, from + span * (e.clientX - box.left) / box.width);
    }}>
      <canvas ref={canvas} aria-label={buffer.numberOfChannels === 2 ? 'Stereo waveform' : 'Mono waveform'} />
      <div className="sample-mask" style={{ left: 0, width: position(region.startFrame) }} />
      <div className="sample-mask" style={{ left: position(region.endFrame), right: 0 }} />
      {loop && <div className="sample-loop" style={{ left: position(region.loopStart), width: (percent(region.loopEnd) - percent(region.loopStart)) + '%' }} />}
      <div ref={cursor} hidden className="sample-playhead" data-from={from} data-span={span} />
      {points.map(key => {
        if (region[key] < from || region[key] > from + span) return null;
        const end = key === 'endFrame' || key === 'loopEnd';
        const isLoop = key === 'loopStart' || key === 'loopEnd';
        return <button key={key} type="button" className={'sample-handle' + (end ? ' end' : '') + (isLoop ? ' loop' : '')}
          style={{ left: position(region[key]) }} aria-label={labels[key] + ' marker'} role="slider"
          aria-valuemin={0} aria-valuemax={frames} aria-valuenow={region[key]}
          title={labels[key] + ' · ' + region[key] + ' frames'}
          onPointerDown={e => {
            if (e.button !== 0 || drag.current) return;
            e.preventDefault();
            e.currentTarget.setPointerCapture(e.pointerId);
            drag.current = { key, initial: region, x: e.clientX, pointer: e.pointerId };
          }}
          onPointerMove={e => { const next = dragged(e); if (next) onDraft(next); }}
          onPointerUp={e => {
            const next = dragged(e);
            if (!next) return;
            const changed = next[key] !== drag.current!.initial[key];
            drag.current = undefined;
            onDraft(null);
            if (changed) onCommit(next);
          }}
          onLostPointerCapture={() => { drag.current = undefined; onDraft(null); }}
          onKeyDown={e => {
            if (e.key !== 'ArrowLeft' && e.key !== 'ArrowRight') return;
            e.preventDefault(); e.stopPropagation();
            onCommit(movePoint(region, key, region[key] + (e.key === 'ArrowLeft' ? -1 : 1) * (e.shiftKey ? 100 : 1), frames));
          }}>
          <span>{isLoop ? end ? 'L2' : 'L1' : end ? 'E' : 'S'}</span>
        </button>;
      })}
    </div>
    <div className="sample-scale">{[0, .5, 1].map(f => <span key={f}>{((from + f * span) / rate).toFixed(3)}s</span>)}</div>
    <div className="sample-zoom">
      <button className="tiny" disabled={span === frames} onClick={() => zoom(frames)}>Fit</button>
      <button className="tiny" aria-label="Zoom out" disabled={span === frames} onClick={() => zoom(span * 2)}>−</button>
      <input type="range" min={0} max={frames - span} value={from} disabled={span === frames} aria-label="Waveform scroll"
        onChange={e => setView({ from: Number(e.target.value), span })} />
      <button className="tiny" aria-label="Zoom in" disabled={span <= 16} onClick={() => zoom(span / 2)}>+</button>
      <button className="tiny" onClick={() => zoom(region.endFrame - region.startFrame, (region.startFrame + region.endFrame) / 2)}>Region</button>
    </div>
  </div>;
}
