import { svgPoint, useSvgSize } from './svgPoint';
import { useRef, useState } from 'react';
import { clamp, movePatternNote, noteName, snapBeat, type PatternNote } from '../editor/patterns';
import { PatternField } from './PatternField';
const left = 64, top = 24;
export function SequencerEditor({ data, change, snap }: { data: Record<string, unknown>; change: (data: Record<string, unknown>) => void; snap: number }) {
  const { ref, width: W, height: H } = useSvgSize(370), right = W - 20, bottom = H - 26;
  const notes = data.notes as PatternNote[], length = Math.max(.015625, Number(data.length));
  const [selected, setSelected] = useState<number | null>(notes.length ? 0 : null);
  const [start, setStart] = useState(0), [span, setSpan] = useState(Math.min(8, length));
  const [low, setLow] = useState(Math.max(0, Math.min(103, Math.floor((Math.min(60, ...notes.map((n) => n.note)) - 4) / 12) * 12)));
  const viewSpan = Math.max(.015625, Math.min(span, length)), viewStart = clamp(start, 0, Math.max(0, length - viewSpan));
  const rowHeight = (bottom - top) / 25, high = low + 24;
  const note = selected === null ? undefined : notes[selected];
  const drag = useRef<{ index: number; original: PatternNote; beat: number; pitch: number; resize: boolean } | null>(null);
  const putNotes = (next: PatternNote[]) => change({ ...data, notes: next });
  const update = (patch: Partial<PatternNote>) => putNotes(notes.map((n, i) => i === selected ? { ...n, ...patch } : n));
  const x = (beat: number) => left + (beat - viewStart) / viewSpan * (right - left), y = (pitch: number) => top + (high - pitch) * rowHeight;
  const locate = (e: React.PointerEvent<SVGSVGElement> | React.MouseEvent<SVGSVGElement>) => { const p = svgPoint(e.currentTarget, e.clientX, e.clientY); return { beat: viewStart + (p.x - left) / (right - left) * viewSpan, pitch: high - Math.floor((p.y - top) / rowHeight) }; };
  const add = (beat: number, pitch: number, source?: PatternNote) => { if (notes.length >= 1024) return; const at = clamp(snapBeat(beat, snap), 0, Math.max(0, length - .015625)); const n = { beat: at, duration: Math.min(source?.duration ?? (snap || .25), length - at), note: clamp(Math.round(pitch), 0, 127), velocity: source?.velocity ?? 100, channel: source?.channel ?? 0 }; putNotes([...notes, n]); setSelected(notes.length); };
  const remove = () => { if (selected !== null) { putNotes(notes.filter((_, i) => i !== selected)); setSelected(null); } };
  const divisions = Math.min(32, Math.max(1, Math.round(viewSpan / (snap || .25))));
  return <>
    <div className="pattern-tools">
      <PatternField label="Start beat" value={viewStart} min={0} max={Math.max(0, length - viewSpan)} onChange={(v) => setStart(clamp(v, 0, length - viewSpan))} />
      <label>Visible beats<select aria-label="Visible beats" value={span} onChange={(e) => setSpan(Number(e.target.value))}>{[...new Set([1, 2, 4, 8, 16, 32, length])].sort((a, b) => a - b).map((v) => <option key={v} value={v}>{v === length ? `All (${v})` : v}</option>)}</select></label>
      <button type="button" aria-label="Previous beats" onClick={() => setStart(Math.max(0, viewStart - viewSpan))}>←</button><button type="button" aria-label="Next beats" onClick={() => setStart(Math.min(length - viewSpan, viewStart + viewSpan))}>→</button>
      <label>Pitch range<select aria-label="Pitch range" value={low} onChange={(e) => setLow(Number(e.target.value))}>{[...new Set([...Array.from({ length: 9 }, (_, i) => i * 12), 103, low])].sort((a, b) => a - b).map((n) => <option key={n} value={n}>{noteName(n)} – {noteName(n + 24)}</option>)}</select></label>
      <span className="muted">{notes.length} / 1024 notes</span>
    </div>
    <svg ref={ref} className="pattern-canvas piano-roll" viewBox={`0 0 ${W} ${H}`} role="application" aria-label="Piano roll editor" tabIndex={0}
      onPointerDown={(e) => { if (e.button !== 0) return; e.currentTarget.focus({ preventScroll: true }); const id = (e.target as SVGElement).getAttribute('data-note'); if (id !== null) { const index = Number(id), at = locate(e); setSelected(index); drag.current = { index, original: { ...notes[index] }, beat: at.beat, pitch: at.pitch, resize: (e.target as SVGElement).getAttribute('data-resize') === 'true' }; e.currentTarget.setPointerCapture(e.pointerId); } else setSelected(null); }}
      onPointerMove={(e) => { const d = drag.current; if (!d) return; const at = locate(e); const next = d.resize ? { ...d.original, duration: clamp(snapBeat(d.original.duration + at.beat - d.beat, snap), .000001, length - d.original.beat) } : movePatternNote(d.original, snapBeat(d.original.beat + at.beat - d.beat, snap), d.original.note + at.pitch - d.pitch, length); putNotes(notes.map((n, i) => i === d.index ? next : n)); }}
      onPointerUp={(e) => { drag.current = null; if (e.currentTarget.hasPointerCapture(e.pointerId)) e.currentTarget.releasePointerCapture(e.pointerId); }} onPointerCancel={() => { drag.current = null; }}
      onDoubleClick={(e) => { if (!(e.target as SVGElement).hasAttribute('data-note')) { const at = locate(e); add(at.beat, at.pitch); } }}
      onKeyDown={(e) => { if (!note) return; if (e.key === 'Delete' || e.key === 'Backspace') remove(); else if (e.key === 'ArrowLeft' || e.key === 'ArrowRight') update(movePatternNote(note, note.beat + (e.key === 'ArrowLeft' ? -1 : 1) * (snap || .01), note.note, length)); else if (e.key === 'ArrowUp' || e.key === 'ArrowDown') update({ note: clamp(note.note + (e.key === 'ArrowUp' ? 1 : -1), 0, 127) }); else return; e.preventDefault(); }}>
      <defs><clipPath id="piano-notes-clip"><rect x={left} y={top} width={right - left} height={bottom - top} /></clipPath></defs>
      {Array.from({ length: 25 }, (_, i) => { const pitch = high - i, black = [1, 3, 6, 8, 10].includes(pitch % 12); return <g key={pitch}><rect className={black ? 'piano-row black' : 'piano-row'} x={left} y={y(pitch)} width={right - left} height={rowHeight} /><rect className={black ? 'piano-key black' : 'piano-key'} x={0} y={y(pitch)} width={left - 1} height={rowHeight} /><text x={left - 9} y={y(pitch) + rowHeight * .76} textAnchor="end">{noteName(pitch)}</text></g>; })}
      {Array.from({ length: divisions + 1 }, (_, i) => { const beat = viewStart + viewSpan * i / divisions; return <g key={i}><path className={Math.abs(beat - Math.round(beat)) < 1e-8 ? 'beat-line' : 'curve-grid'} d={`M${x(beat)} ${top}V${bottom}`} />{(i % Math.max(1, Math.ceil(divisions / 8)) === 0 || i === divisions) && <text x={x(beat)} y={15} textAnchor="middle">{Number(beat.toPrecision(4))}</text>}</g>; })}
      <g clipPath="url(#piano-notes-clip)">{notes.map((n, i) => n.beat + n.duration < viewStart || n.beat > viewStart + viewSpan || n.note < low || n.note > high ? null : <g key={i}>
        <rect data-note={i} x={x(n.beat)} y={y(n.note) + 1} width={Math.max(4, n.duration / viewSpan * (right - left))} height={rowHeight - 2} rx={2} className={`piano-note${selected === i ? ' active' : ''}`} fillOpacity={.45 + n.velocity / 127 * .55}><title>{noteName(n.note)} · beat {n.beat} · {n.duration} beats · velocity {n.velocity}</title></rect>
        {n.duration / viewSpan * (right - left) > 12 && <rect data-note={i} data-resize="true" x={x(n.beat + n.duration) - 7} y={y(n.note) + 2} width={6} height={rowHeight - 4} className="note-resize" />}
      </g>)}</g>
    </svg>
    <p className="pattern-hint">Double-click to draw a note · Drag to move · Drag its right edge to resize · Arrow keys to move the selected note · Empty spaces are rests</p>
    <div className="pattern-selection">
      <label>Selected note<select aria-label="Selected note" value={selected ?? ''} onChange={(e) => setSelected(e.target.value === '' ? null : Number(e.target.value))}><option value="">None</option>{notes.map((n, i) => <option key={i} value={i}>{noteName(n.note)} · Beat {Number(n.beat.toPrecision(5))}</option>)}</select></label>
      {note && <><PatternField label="Note beat" value={note.beat} min={0} max={length - note.duration} onChange={(beat) => update({ beat })} /><PatternField label="Duration (beats)" value={note.duration} min={.000001} max={length - note.beat} onChange={(duration) => update({ duration })} /><PatternField label="MIDI note" value={note.note} min={0} max={127} step={1} onChange={(pitch) => update({ note: pitch })} /><PatternField label="Velocity" value={note.velocity} min={1} max={127} step={1} onChange={(velocity) => update({ velocity })} /><PatternField label="MIDI channel" value={note.channel + 1} min={1} max={16} step={1} onChange={(channel) => update({ channel: channel - 1 })} /></>}
      <button type="button" disabled={notes.length >= 1024} onClick={() => add(viewStart, 60)}>Add note</button>
      <button type="button" disabled={!note || notes.length >= 1024} onClick={() => note && add(note.beat + note.duration, note.note, note)}>Duplicate note</button>
      <button type="button" disabled={!note} onClick={remove}>Delete note</button>
      <button type="button" disabled={!notes.length} onClick={() => { putNotes([]); setSelected(null); }}>Clear pattern</button>
    </div>
  </>;
}
