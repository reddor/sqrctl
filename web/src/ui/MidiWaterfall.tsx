import { useState } from 'react';
import { useConnectionMonitor } from '../editor/monitor';
import { noteName } from '../editor/patterns';
import type { MidiHistory } from '../editor/midiWaterfall';

export function MidiWaterfall() {
  const live = useConnectionMonitor((state) => state.midi);
  const [frozen, setFrozen] = useState<MidiHistory | null>(null);
  const [seconds, setSeconds] = useState(8), [range, setRange] = useState('auto');
  const history = frozen ?? live;
  const now = history?.time ?? 0;
  const notes = history?.notes.filter((note) => (note.end ?? now) >= now - seconds) ?? [];
  const low = range === 'all' ? 0 : Math.max(0, Math.min(48, Math.floor((Math.min(60, ...notes.map((note) => note.note)) - 2) / 12) * 12));
  const high = range === 'all' ? 127 : Math.min(127, Math.max(83, Math.ceil((Math.max(72, ...notes.map((note) => note.note)) + 3) / 12) * 12 - 1));
  const width = 528 / (high - low + 1);
  const y = (time: number) => 20 + Math.max(0, Math.min(seconds, time - now + seconds)) / seconds * 300;
  const keys = Array.from({ length: high - low + 1 }, (_, i) => low + i);
  return <>
    <svg className="connection-scope midi-waterfall" viewBox="0 0 600 380" role="img" aria-label="MIDI note waterfall">
      {keys.map((note) => <rect key={note} x={48 + (note - low) * width} y="20" width={width} height="300" className={[1, 3, 6, 8, 10].includes(note % 12) ? 'waterfall-black-lane' : 'waterfall-white-lane'} />)}
      {[0, 1, 2, 3, 4].map((i) => <g key={i}><path className="curve-grid" d={`M48 ${20 + i * 75}H576`} /><text x="40" y={26 + i * 75} textAnchor="end">{i === 4 ? 'now' : `−${seconds * (1 - i / 4)}s`}</text></g>)}
      {notes.map((note) => <rect key={note.id} data-note={note.note} data-held={note.end === null} className="waterfall-note" x={48 + (note.note - low) * width + .6} y={y(note.start)} width={Math.max(1, width - 1.2)} height={Math.max(2, y(note.end ?? now) - y(note.start))} rx="1.5" fill={`hsl(${265 + note.channel * 37} 75% 68%)`} opacity={.45 + note.velocity / 127 * .55}>
        <title>{noteName(note.note)} · velocity {note.velocity} · ch {note.channel + 1}{note.end === null ? ' · held' : ` · ${Math.round((note.end - note.start) * 1000)} ms`}</title>
      </rect>)}
      <path d="M48 320H576" className="scope-zero" />
      {keys.map((note) => <g key={note}><rect x={48 + (note - low) * width} y="327" width={Math.max(1, width - .5)} height={[1, 3, 6, 8, 10].includes(note % 12) ? 16 : 24} className={[1, 3, 6, 8, 10].includes(note % 12) ? 'waterfall-black-key' : 'waterfall-white-key'} />{note % 12 === 0 && <text x={48 + (note - low + .5) * width} y="369" textAnchor="middle">{noteName(note)}</text>}</g>)}
      {!notes.length && <text className="scope-empty" x="312" y="163" textAnchor="middle">Waiting for notes</text>}
    </svg>
    <div className="scope-controls">
      <select aria-label="Waterfall time window" value={seconds} onChange={(event) => setSeconds(Number(event.target.value))}><option value={4}>4 seconds</option><option value={8}>8 seconds</option><option value={16}>16 seconds</option></select>
      <select aria-label="Waterfall pitch range" value={range} onChange={(event) => setRange(event.target.value)}><option value="auto">Auto pitch range</option><option value="all">All notes</option></select>
      <button disabled={!history} aria-pressed={!!frozen} onClick={() => setFrozen(frozen ? null : history)}>{frozen ? 'Resume' : 'Freeze'}</button>
    </div>
    <p className="muted scope-help">Pitch runs left to right; recent notes scroll upward from “now”. Length shows held duration, brightness shows velocity, and color identifies the MIDI channel. Sustain pedal is included.{frozen ? ' Frozen.' : ''}</p>
    {history?.dropped && <p className="muted scope-help">Some older events were dropped during a busy or interrupted capture.</p>}
  </>;
}
