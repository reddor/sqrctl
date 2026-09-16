import { useEffect, useId, useRef, useState } from 'react';
import { svgPoint, useSvgSize } from './svgPoint';
import { clamp, noteName, snapBeat, type PatternNote } from '../editor/patterns';
import { MAX_PATTERN_NOTES, moveNotes, notesInBox, pasteNotes, resizeNotes, selectedNotes } from '../editor/pianoRoll';
import { PatternField } from './PatternField';

const left = 64, top = 24, visiblePitches = 25;
// An internal note clipboard works between patterns in this editor session.
let clipboard: PatternNote[] = [];
type Point = { x: number; y: number; beat: number; pitch: number };
type Gesture = { kind: 'notes' | 'box'; original: PatternNote[]; selection: number[]; anchor: number; origin: Point; at: Point; moved: boolean; resize: boolean; copy: boolean; additive: boolean };

export function SequencerEditor({ data, change, snap, disabled = false }: { data: Record<string, unknown>; change: (data: Record<string, unknown>) => void; snap: number; disabled?: boolean }) {
  const { ref, width: W, height: H } = useSvgSize(370), right = W - 20, bottom = H - 26;
  const clipId = useId();
  const notes = data.notes as PatternNote[], length = Math.max(.015625, Number(data.length));
  const [selection, setSelection] = useState<number[]>(notes.length ? [0] : []);
  const selected = selection.filter(i => !!notes[i]), single = selected.length === 1 ? notes[selected[0]] : undefined;
  const [start, setStart] = useState(0), [span, setSpan] = useState(Math.min(8, length));
  const [low, setLow] = useState(Math.max(0, Math.min(103, Math.floor((Math.min(60, ...notes.map(n => n.note)) - 4) / 12) * 12)));
  const [cursor, setCursor] = useState(0), [message, setMessage] = useState('');
  const [marquee, setMarquee] = useState<{ from: Point; to: Point } | null>(null), [copying, setCopying] = useState(false);
  const gesture = useRef<Gesture | null>(null), wheelPitch = useRef(0);
  const viewSpan = Math.max(.015625, Math.min(span, length)), viewStart = clamp(start, 0, Math.max(0, length - viewSpan));
  const rowHeight = (bottom - top) / visiblePitches, high = low + visiblePitches - 1;
  const x = (beat: number) => left + (beat - viewStart) / viewSpan * (right - left), y = (pitch: number) => top + (high - pitch) * rowHeight;
  const locate = (event: { currentTarget: SVGSVGElement; clientX: number; clientY: number }): Point => {
    const p = svgPoint(event.currentTarget, event.clientX, event.clientY);
    return { x: p.x, y: p.y, beat: viewStart + (p.x - left) / (right - left) * viewSpan, pitch: high + .5 - (p.y - top) / rowHeight };
  };
  const put = (next: PatternNote[]) => { if (!disabled) { setMessage(''); change({ ...data, notes: next }); } };
  const attempt = (action: () => void) => { try { action(); } catch (error) { setMessage(error instanceof Error ? error.message : String(error)); } };
  const update = (patch: Partial<PatternNote>) => put(notes.map((n, i) => i === selected[0] ? { ...n, ...patch } : n));
  const remove = () => { put(notes.filter((_, i) => !selected.includes(i))); setSelection([]); };
  const insert = (source: PatternNote[], beat: number) => attempt(() => {
    if (!source.length) { setMessage('Copy some notes first.'); return; }
    const next = pasteNotes(notes, source, beat, length); put(next);
    setSelection(source.map((_, i) => notes.length + i));
    setCursor(Math.min(length, Math.max(...next.slice(notes.length).map(n => n.beat + n.duration))));
  });
  const duplicate = () => { const source = selectedNotes(notes, selected); if (source.length) insert(source, Math.max(...source.map(n => n.beat + n.duration))); };
  const add = (beat: number, pitch: number) => {
    if (notes.length >= MAX_PATTERN_NOTES) { setMessage('Patterns support up to 1024 notes.'); return; }
    const at = clamp(snapBeat(beat, snap), 0, Math.max(0, length - .015625));
    put([...notes, { beat: at, duration: Math.min(snap || .25, length - at), note: clamp(Math.round(pitch), 0, 127), velocity: 100, channel: 0 }]);
    setSelection([notes.length]);
  };
  const moveSelection = (beats: number, pitch: number) => put(moveNotes(notes, selected, beats, pitch, length));
  const drawGesture = (g: Gesture, at: Point, copy: boolean) => {
    g.at = at;
    if (!g.moved && Math.hypot(at.x - g.origin.x, at.y - g.origin.y) < 3) return;
    g.moved = true;
    if (g.kind === 'box') {
      const hits = notesInBox(g.original, g.origin.beat, at.beat, g.origin.pitch, at.pitch);
      setSelection([...new Set([...(g.additive ? g.selection : []), ...hits])]);
      setMarquee({ from: g.origin, to: at }); return;
    }
    const source = g.original[g.anchor];
    const delta = g.resize ? snapBeat(source.duration + at.beat - g.origin.beat, snap) - source.duration : snapBeat(source.beat + at.beat - g.origin.beat, snap) - source.beat;
    if (copy && !g.resize && g.original.length + g.selection.length > MAX_PATTERN_NOTES) {
      put(g.original); setSelection(g.selection); setCopying(false);
      setMessage('Patterns support up to 1024 notes; there is no room to copy this selection.'); return;
    }
    g.copy = copy && !g.resize;
    const next = g.resize ? resizeNotes(g.original, g.selection, delta, length) : moveNotes(g.original, g.selection, delta, Math.round(at.pitch - g.origin.pitch), length, g.copy);
    put(next); setCopying(g.copy);
    setSelection(g.copy ? g.selection.map((_, i) => g.original.length + i) : g.selection);
  };
  const finish = (cancel = false) => {
    const g = gesture.current;
    if (cancel && g) { if (g.kind === 'notes' && g.moved) put(g.original); setSelection(g.selection); }
    gesture.current = null; setMarquee(null); setCopying(false);
  };
  const wheel = useRef<(event: WheelEvent) => void>(() => {});
  wheel.current = event => {
    if (disabled) return;
    event.preventDefault();
    if (gesture.current) return;
    const unit = event.deltaMode === 1 ? 16 : event.deltaMode === 2 ? H : 1;
    const dy = event.deltaY * unit, dx = event.deltaX * unit;
    if (event.ctrlKey || event.metaKey) {
      const anchor = clamp((svgPoint(ref.current!, event.clientX, event.clientY).x - left) / (right - left), 0, 1);
      const next = clamp(viewSpan * Math.exp(dy * .002), Math.min(.25, length), length);
      setSpan(next); setStart(clamp(viewStart + anchor * (viewSpan - next), 0, length - next));
    } else if (event.shiftKey || Math.abs(dx) > Math.abs(dy)) {
      setStart(clamp(viewStart + (dx || dy) / (right - left) * viewSpan, 0, Math.max(0, length - viewSpan)));
    } else {
      wheelPitch.current += dy;
      const steps = Math.trunc(wheelPitch.current / 40);
      if (steps) { setLow(value => clamp(value - steps, 0, 103)); wheelPitch.current -= steps * 40; }
    }
  };
  useEffect(() => {
    const svg = ref.current!, onWheel = (event: WheelEvent) => wheel.current(event);
    svg.addEventListener('wheel', onWheel, { passive: false });
    return () => svg.removeEventListener('wheel', onWheel);
  }, [ref]);
  // Anchor the grid to musical beats, even when scrolling or zooming starts
  // the viewport between beats. Keep enough space for readable ruler labels.
  const gridStep = (snap || .25) * Math.max(1, Math.ceil(viewSpan / (snap || .25) / 128));
  const firstGridBeat = Math.ceil(viewStart / gridStep) * gridStep;
  const gridBeats = Array.from({ length: Math.max(0, Math.floor((viewStart + viewSpan - firstGridBeat) / gridStep + 1e-9) + 1) }, (_, i) => firstGridBeat + i * gridStep);
  const labelStep = Math.max(gridStep, 2 ** Math.ceil(Math.log2(viewSpan / 8)));

  return <>
    <div className="pattern-tools">
      <PatternField label="Start beat" value={viewStart} min={0} max={Math.max(0, length - viewSpan)} onChange={v => setStart(clamp(v, 0, length - viewSpan))} />
      <label>Visible beats<select aria-label="Visible beats" value={span} onChange={e => setSpan(Number(e.target.value))}>{[...new Set([1, 2, 4, 8, 16, 32, length, span])].sort((a, b) => a - b).map(v => <option key={v} value={v}>{v === length ? `All (${v})` : Number(v.toPrecision(4))}</option>)}</select></label>
      <button type="button" aria-label="Previous beats" disabled={viewStart === 0} onClick={() => setStart(Math.max(0, viewStart - viewSpan))}>←</button><button type="button" aria-label="Next beats" disabled={viewStart + viewSpan >= length} onClick={() => setStart(Math.min(length - viewSpan, viewStart + viewSpan))}>→</button>
      <output className="pitch-range" aria-label="Pitch range">{noteName(low)} – {noteName(high)}<small>Scroll in the piano roll to change pitch range</small></output>
      <span className="muted">{notes.length} / 1024 notes</span>
    </div>
    <svg ref={ref} className={`pattern-canvas piano-roll${copying ? ' copying' : ''}`} viewBox={`0 0 ${W} ${H}`} role="application" aria-label="Piano roll editor" aria-describedby={`${clipId}-help`} aria-disabled={disabled} tabIndex={disabled ? -1 : 0}
      onPointerDown={e => {
        if (disabled || e.button !== 0 || gesture.current) return;
        e.currentTarget.focus({ preventScroll: true });
        const at = locate(e), id = (e.target as SVGElement).getAttribute('data-note');
        if (id === null && (at.x < left || at.x > right || at.y < top || at.y > bottom)) return;
        const index = id === null ? -1 : Number(id);
        let targets = selected;
        if (index >= 0) {
          targets = e.shiftKey ? selected.includes(index) ? selected.filter(i => i !== index) : [...selected, index] : selected.includes(index) ? selected : [index];
          setSelection(targets);
          if (!targets.includes(index)) return;
        } else {
          if (!e.shiftKey) setSelection([]);
          setCursor(clamp(snapBeat(at.beat, snap), 0, length));
        }
        setMessage('');
        gesture.current = { kind: index >= 0 ? 'notes' : 'box', original: notes, selection: targets, anchor: index, origin: at, at, moved: false, resize: (e.target as SVGElement).getAttribute('data-resize') === 'true', copy: false, additive: e.shiftKey };
        e.currentTarget.setPointerCapture(e.pointerId);
      }}
      onPointerMove={e => { if (gesture.current && !disabled) drawGesture(gesture.current, locate(e), e.ctrlKey || e.metaKey); }}
      onPointerUp={e => { finish(); if (e.currentTarget.hasPointerCapture(e.pointerId)) e.currentTarget.releasePointerCapture(e.pointerId); }}
      onPointerCancel={() => finish(true)} onLostPointerCapture={() => { if (gesture.current) finish(true); }}
      onDoubleClick={e => { if (disabled || (e.target as SVGElement).hasAttribute('data-note')) return; const at = locate(e); if (at.x >= left && at.x <= right && at.y >= top && at.y <= bottom) add(at.beat, at.pitch); }}
      onKeyDown={e => {
        if (disabled) return;
        const modifier = e.ctrlKey || e.metaKey, key = e.key.toLowerCase(), g = gesture.current;
        if (g) {
          if (key === 'escape') { e.preventDefault(); e.stopPropagation(); finish(true); }
          else if (g.kind === 'notes' && (key === 'control' || key === 'meta')) { e.preventDefault(); drawGesture(g, g.at, true); }
          else if (modifier && ['z', 'y', 'd', 'c', 'v', 'x', 'a'].includes(key)) { e.preventDefault(); e.stopPropagation(); }
          return;
        }
        if (modifier && key === 'a') setSelection(notes.map((_, i) => i));
        else if (modifier && (key === 'c' || key === 'x')) { if (selected.length) { clipboard = structuredClone(selectedNotes(notes, selected)); setMessage(`${clipboard.length} notes copied`); if (key === 'x') remove(); } }
        else if (modifier && key === 'v') insert(clipboard, clamp(snapBeat(cursor, snap), 0, length));
        else if (modifier && key === 'd') duplicate();
        else if (key === 'escape' && selected.length) setSelection([]);
        else if (key === 'pageup' || key === 'pagedown') setLow(clamp(low + (key === 'pageup' ? 12 : -12), 0, 103));
        else if (key === 'delete' || key === 'backspace') remove();
        else if (key === 'arrowleft' || key === 'arrowright') moveSelection((key === 'arrowleft' ? -1 : 1) * (snap || .01), 0);
        else if (key === 'arrowup' || key === 'arrowdown') moveSelection(0, (key === 'arrowup' ? 1 : -1) * (e.shiftKey ? 12 : 1));
        else return;
        e.preventDefault(); e.stopPropagation();
      }}
      onKeyUp={e => { const g = gesture.current; if (g?.kind === 'notes' && ['Control', 'Meta'].includes(e.key)) drawGesture(g, g.at, e.ctrlKey || e.metaKey); }}>
      <defs><clipPath id={clipId}><rect x={left} y={top} width={right - left} height={bottom - top} /></clipPath></defs>
      {Array.from({ length: visiblePitches }, (_, i) => { const pitch = high - i, black = [1, 3, 6, 8, 10].includes(pitch % 12); return <g key={pitch}><rect className={black ? 'piano-row black' : 'piano-row'} x={left} y={y(pitch)} width={right - left} height={rowHeight} /><rect className={black ? 'piano-key black' : 'piano-key'} x={0} y={y(pitch)} width={left - 1} height={rowHeight} /><text x={left - 9} y={y(pitch) + rowHeight * .76} textAnchor="end">{noteName(pitch)}</text></g>; })}
      {gridBeats.map(beat => <g key={beat}><path className={Math.abs(beat - Math.round(beat)) < 1e-8 ? 'beat-line' : 'curve-grid'} d={`M${x(beat)} ${top}V${bottom}`} />{Math.abs(beat / labelStep - Math.round(beat / labelStep)) < 1e-8 && <text x={x(beat)} y={15} textAnchor="middle">{Number(beat.toPrecision(8))}</text>}</g>)}
      <g clipPath={`url(#${clipId})`}>
        <path className="piano-insertion" d={`M${x(cursor)} ${top}V${bottom}`} />
        {notes.map((n, i) => n.beat + n.duration < viewStart || n.beat > viewStart + viewSpan || n.note < low || n.note > high ? null : <g key={i}>
          <rect data-note={i} x={x(n.beat)} y={y(n.note) + 1} width={Math.max(4, n.duration / viewSpan * (right - left))} height={rowHeight - 2} rx={2} className={`piano-note${selected.includes(i) ? ' active' : ''}`} fillOpacity={.45 + n.velocity / 127 * .55}><title>{noteName(n.note)} · beat {n.beat} · {n.duration} beats · velocity {n.velocity}</title></rect>
          {n.duration / viewSpan * (right - left) > 12 && <rect data-note={i} data-resize="true" x={x(n.beat + n.duration) - 7} y={y(n.note) + 2} width={6} height={rowHeight - 4} className="note-resize" />}
        </g>)}
        {marquee && <rect className="piano-marquee" x={Math.min(marquee.from.x, marquee.to.x)} y={Math.min(marquee.from.y, marquee.to.y)} width={Math.abs(marquee.to.x - marquee.from.x)} height={Math.abs(marquee.to.y - marquee.from.y)} />}
      </g>
    </svg>
    <div className="piano-help" id={`${clipId}-help`}><p className="pattern-hint">Scroll: pitch · Shift-scroll: time · Ctrl/Cmd-scroll: zoom<br />Drag empty space: select · Shift-click: toggle · Ctrl/Cmd-drag: copy · Double-click: draw</p><details><summary>Keyboard shortcuts</summary><p>Ctrl/Cmd + A: select all · C / X / V: copy / cut / paste · D: duplicate<br />Arrows: move notes · Shift ↑ / ↓: transpose octave · Page Up / Down: view octave<br />Delete: remove selection · Escape: cancel drag / clear selection · Ctrl/Cmd Z: undo<br />Click empty space to place the blue insertion marker for paste.</p></details></div>
    {message && <p className="piano-message" role="status">{message}</p>}
    <div className="pattern-selection piano-selection">
      <span className="piano-selection-count" role="status" aria-label="Note selection">{selected.length ? `${selected.length} ${selected.length === 1 ? 'note' : 'notes'} selected` : 'No notes selected'}</span>
      {selected.length <= 1 && <label>Selected note<select aria-label="Selected note" value={selected[0] ?? ''} onChange={e => setSelection(e.target.value === '' ? [] : [Number(e.target.value)])}><option value="">None</option>{notes.map((n, i) => <option key={i} value={i}>{noteName(n.note)} · Beat {Number(n.beat.toPrecision(5))}</option>)}</select></label>}
      {single && <><PatternField label="Note beat" value={single.beat} min={0} max={length - single.duration} onChange={beat => update({ beat })} /><PatternField label="Duration (beats)" value={single.duration} min={.000001} max={length - single.beat} onChange={duration => update({ duration })} /><PatternField label="MIDI note" value={single.note} min={0} max={127} step={1} onChange={pitch => update({ note: pitch })} /><PatternField label="Velocity" value={single.velocity} min={1} max={127} step={1} onChange={velocity => update({ velocity })} /><PatternField label="MIDI channel" value={single.channel + 1} min={1} max={16} step={1} onChange={channel => update({ channel: channel - 1 })} /></>}
      {selected.length > 1 && <><button type="button" onClick={() => moveSelection(0, -12)}>Octave down</button><button type="button" onClick={() => moveSelection(0, 12)}>Octave up</button><span className="muted">Drag notes or their edges to move or resize the selection.</span></>}
      <button type="button" disabled={notes.length >= MAX_PATTERN_NOTES} onClick={() => add(viewStart, clamp(60, low, high))}>Add note</button>
      <button type="button" disabled={!notes.length} onClick={() => setSelection(notes.map((_, i) => i))}>Select all notes</button>
      <button type="button" disabled={!selected.length || notes.length + selected.length > MAX_PATTERN_NOTES} onClick={duplicate}>{selected.length > 1 ? 'Duplicate notes' : 'Duplicate note'}</button>
      <button type="button" disabled={!selected.length} onClick={remove}>{selected.length > 1 ? 'Delete notes' : 'Delete note'}</button>
      <button type="button" disabled={!notes.length} onClick={() => { put([]); setSelection([]); }}>Clear pattern</button>
    </div>
  </>;
}
