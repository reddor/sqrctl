import { useRef, useState } from 'react';
import { useEditor } from '../editor/store';
import { mixerName, mixerSendPort, mixerSendTaps } from '../editor/mixer';
import type { EngineDocument, EngineNode } from '../editor/types';

export function AuxSend({ channel, bus, doc }: { channel: EngineNode; bus: EngineNode; doc: EngineDocument }) {
  const connected = useEditor((s) => s.connected);
  const port = mixerSendPort(bus.id), name = mixerName(doc, bus), tap = mixerSendTaps(channel)[bus.id] ?? 'out';
  const wired = doc.connections.some((e) => e.to === channel.id && e.input === port);
  const [draft, setDraft] = useState<number | null>(null), version = useRef(0);
  const drag = useRef<{ y: number; value: number } | null>(null);
  const value = draft ?? channel.parameters[port]?.[0] ?? 0, disabled = !connected || wired;
  const change = (next: number) => {
    next = Math.max(0, Math.min(1, Math.round(next * 1000) / 1000));
    setDraft(next); const current = ++version.current;
    void useEditor.getState().setMixerSend(channel.id, bus.id, next, tap).then(() => { if (current === version.current) setDraft(null); });
  };
  const end = () => { drag.current = null; useEditor.getState().endGesture(); };
  return <div className="mixer-aux-send">
    <div className={`mixer-knob${disabled ? ' disabled' : ''}`} role="slider" tabIndex={disabled ? -1 : 0}
      aria-label={`Send to ${name}`} aria-valuemin={0} aria-valuemax={1} aria-valuenow={value} aria-disabled={disabled}
      aria-valuetext={wired ? 'Driven by a signal connection' : `${value.toFixed(2)} · ${tap === 'pre' ? 'Pre' : 'Post'}-fader`}
      title={`${name}: ${value.toFixed(2)} · Drag up/down, Shift for fine adjustment, double-click to reset`}
      onPointerDown={(e) => { if (disabled || e.button !== 0) return; e.preventDefault(); e.currentTarget.focus(); e.currentTarget.setPointerCapture(e.pointerId); drag.current = { y: e.clientY, value }; useEditor.getState().beginGesture(); }}
      onPointerMove={(e) => { if (drag.current) change(drag.current.value + (drag.current.y - e.clientY) / (e.shiftKey ? 1000 : 100)); }}
      onPointerUp={end} onPointerCancel={end} onBlur={end} onDoubleClick={() => { if (!disabled) change(0); }}
      onKeyDown={(e) => {
        if (disabled || !['ArrowUp', 'ArrowRight', 'ArrowDown', 'ArrowLeft', 'Home', 'End'].includes(e.key)) return;
        e.preventDefault(); e.stopPropagation();
        if (!e.repeat) useEditor.getState().beginGesture();
        change(e.key === 'Home' ? 0 : e.key === 'End' ? 1 : value + (['ArrowUp', 'ArrowRight'].includes(e.key) ? 1 : -1) * (e.shiftKey ? .001 : .01));
      }} onKeyUp={(e) => { e.stopPropagation(); end(); }}>
      <svg viewBox="0 0 32 32" aria-hidden="true">
        <circle cx="16" cy="16" r="12" pathLength="100" strokeDasharray="75 25" transform="rotate(135 16 16)" className="mixer-knob-track" />
        <circle cx="16" cy="16" r="12" pathLength="100" strokeDasharray={`${75 * value} 100`} transform="rotate(135 16 16)" className="mixer-knob-value" />
        <path d="M16 16V8" transform={`rotate(${-135 + 270 * value} 16 16)`} className="mixer-knob-needle" />
      </svg>
    </div>
    <div className="mixer-aux-send-label"><span title={`${name} (${bus.id})`}>{name}</span>
      <div><output>{wired ? 'Link' : value.toFixed(2)}</output><button disabled={!connected} className="mixer-send-tap" aria-label={`Send tap to ${name}`}
        title={`${tap === 'pre' ? 'Pre' : 'Post'}-fader · Click to switch`} onClick={() => void useEditor.getState().setMixerSend(channel.id, bus.id, value, tap === 'out' ? 'pre' : 'out')}>{tap === 'pre' ? 'PRE' : 'POST'}</button></div>
    </div>
  </div>;
}
