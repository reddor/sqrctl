import { useCallback, useEffect, useRef, useState } from 'react';
import { controlMidiNode, useEditor } from '../editor/store';
import type { EngineNode } from '../editor/types';

const names = ['C', 'C♯', 'D', 'D♯', 'E', 'F', 'F♯', 'G', 'G♯', 'A', 'A♯', 'B', 'C'];
const keys = ['a', 'w', 's', 'e', 'd', 'f', 't', 'g', 'y', 'h', 'u', 'j', 'k'];
const whitePositions = [0, 1, 1, 2, 2, 3, 4, 4, 5, 5, 6, 6, 7];

export function Keyboard({ node }: { node: EngineNode }) {
  const connected = useEditor((s) => s.connected);
  const muted = useEditor((s) => s.localAudio && !s.audible);
  const midiTarget = useEditor((s) => controlMidiNode(s)?.id === node.id);
  const [octave, setOctave] = useState(4);
  const [pressed, setPressed] = useState<number[]>([]);
  const held = useRef(new Map<string, number>());
  const piano = useRef<HTMLDivElement>(null);
  const base = (octave + 1) * 12;
  const send = useCallback((pitch: number, on: boolean) => {
    void useEditor.getState().sendNote(node.id, pitch, on, node.incarnation);
  }, [node.id, node.incarnation]);
  const release = useCallback(() => {
    for (const pitch of new Set(held.current.values())) send(pitch, false);
    held.current.clear();
    setPressed([]);
  }, [send]);
  const press = (token: string, pitch: number) => {
    if (!connected || pitch > 127 || held.current.has(token)) return;
    if (![...held.current.values()].includes(pitch)) send(pitch, true);
    held.current.set(token, pitch);
    setPressed([...held.current.values()]);
  };
  const lift = (token: string) => {
    const pitch = held.current.get(token);
    if (pitch === undefined) return;
    held.current.delete(token);
    if (![...held.current.values()].includes(pitch)) send(pitch, false);
    setPressed([...held.current.values()]);
  };
  useEffect(() => {
    const visibility = () => { if (document.visibilityState === 'hidden') release(); };
    window.addEventListener('blur', release);
    document.addEventListener('visibilitychange', visibility);
    return () => {
      release();
      window.removeEventListener('blur', release);
      document.removeEventListener('visibilitychange', visibility);
    };
  }, [release, connected]);
  const changeOctave = (value: number) => { release(); setOctave(value); };

  return <div className="node-keyboard nodrag nopan" onClick={(e) => e.stopPropagation()} onKeyDown={(e) => e.stopPropagation()} onKeyUp={(e) => e.stopPropagation()} onDoubleClick={(e) => e.stopPropagation()}>
    <div className="keyboard-controls">
      <span className={midiTarget ? 'keyboard-midi-target' : undefined}>{midiTarget ? 'Master MIDI target' : 'Play notes'}</span>
      <div className="octave-controls">
        <button aria-label="Octave down" disabled={octave <= -1} onClick={() => changeOctave(octave - 1)}>−</button>
        <span aria-live="polite">Octave {octave}</span>
        <button aria-label="Octave up" disabled={octave >= 9} onClick={() => changeOctave(octave + 1)}>+</button>
      </div>
    </div>
    <div ref={piano} className="piano" tabIndex={connected ? 0 : -1} aria-label="Virtual keyboard"
      onFocusCapture={() => useEditor.getState().selectMidiTarget(node.id)}
      onKeyDown={(e) => {
        if (e.metaKey || e.ctrlKey || e.altKey) return;
        const index = keys.indexOf(e.key.toLowerCase());
        if (index >= 0) { e.preventDefault(); if (!e.repeat) press(`key:${e.code}`, base + index); }
      }}
      onKeyUp={(e) => { lift(`key:${e.code}`); }}
      onBlur={(e) => { if (!e.currentTarget.contains(e.relatedTarget as Node | null)) release(); }}>
      {names.map((name, i) => <button key={i} disabled={!connected || base + i > 127}
        aria-label={`Play ${name}${octave + (i === 12 ? 1 : 0)}`} aria-pressed={pressed.includes(base + i)}
        className={`${name.includes('♯') ? 'black-key' : 'white-key'} ${pressed.includes(base + i) ? 'pressed' : ''}`}
        style={{ left: `${whitePositions[i] * 12.5}%` }}
        onKeyDown={(e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); if (!e.repeat) press(`button:${e.code}`, base + i); } }}
        onKeyUp={(e) => { lift(`button:${e.code}`); }}
        onPointerDown={(e) => { e.preventDefault(); piano.current?.focus({ preventScroll: true }); e.currentTarget.setPointerCapture(e.pointerId); press(`pointer:${e.pointerId}`, base + i); }}
        onPointerUp={(e) => lift(`pointer:${e.pointerId}`)} onPointerCancel={(e) => lift(`pointer:${e.pointerId}`)} onLostPointerCapture={(e) => lift(`pointer:${e.pointerId}`)}>
        <span>{name}</span><small>{keys[i].toUpperCase()}</small>
      </button>)}
    </div>
    <div className="keyboard-hint"><span>{connected ? 'Click keys or focus here and use A–K' : 'Connect an engine to play'}</span>{muted && <button onClick={() => void useEditor.getState().setAudible(true)}>Enable sound</button>}</div>
  </div>;
}
