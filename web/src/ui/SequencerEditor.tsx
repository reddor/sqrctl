import { useEffect, useId, useRef, useState, type ReactNode } from 'react';
import { svgPoint, useSvgSize } from './svgPoint';
import { clamp, MAX_NOTE_BEAT, noteName, snapBeat, type PatternNote } from '../editor/patterns';
import { MAX_PATTERN_NOTES, pianoGrid, moveNotes, notesInBox, pasteNotes, resizeNotes, selectedNotes, changeVelocities, quantizeNotes } from '../editor/pianoRoll';
import { PatternField } from './PatternField';
import { PatternMenu } from './PatternMenu';
import { PianoOverview } from './PianoOverview';
import { PatternPlayhead } from './PatternPlayhead';

const left = 64, top = 24;
// An internal note clipboard works between patterns in this editor session.
let clipboard: PatternNote[] = [];
type Point = { x: number; y: number; beat: number; pitch: number };
type Gesture = { kind: 'notes' | 'box' | 'velocity' | 'length' | 'cursor'; cursor: number; length: number; original: PatternNote[]; selection: number[]; anchor: number; origin: Point; at: Point; moved: boolean; resize: boolean; copy: boolean; additive: boolean };

export interface PianoView {
  start: number;
  span: number;
  left: number;
  right: number;
  pan: (beat: number) => void;
}

export function SequencerEditor({ data, change, snap, disabled = false, toolbarStart, toolbarEnd, lyrics }: {
  data: Record<string, unknown>; change: (data: Record<string, unknown>) => void; snap: number; disabled?: boolean;
  toolbarStart?: ReactNode; toolbarEnd?: ReactNode; lyrics?: (view: PianoView) => ReactNode;
}) {
  const { ref, width: W, height: H } = useSvgSize(460), right = W - 20, bottom = H - (lyrics ? 96 : 148);
  const clipId = useId();
  const velocityTop = bottom + 36, velocityBottom = H - 16, velocityHeight = velocityBottom - velocityTop;
  const visiblePitches = H < 400 ? 13 : 25;
  const notes = data.notes as PatternNote[], length = Math.max(.015625, Number(data.length));
  const [selection, setSelection] = useState<number[]>(notes.length ? [0] : []);
  const selected = selection.filter(i => !!notes[i]), single = selected.length === 1 ? notes[selected[0]] : undefined;
  const [span, setSpan] = useState(Math.min(lyrics ? 12 : 8, length));
  const [start, setStart] = useState(() => {
    const first = Math.min(...notes.map(n => n.beat));
    return notes.length && first >= span ? Math.max(0, first - span / 4) : 0;
  });
  useEffect(() => {
    if (lyrics) setStart(at => at >= length ? 0 : at);
  }, [length]);
  const [low, setLow] = useState(() => {
    if (lyrics) {
      const pitches = notes.map(n => n.note);
      const center = pitches.length ? (Math.min(...pitches) + Math.max(...pitches)) / 2 : 48;
      return clamp(Math.round(center - (visiblePitches - 1) / 2), 0, 128 - visiblePitches);
    }
    const min = notes.length ? Math.min(...notes.map(n => n.note)) : 60;
    const max = notes.length ? Math.max(...notes.map(n => n.note)) : 60;
    const base = Math.floor((min - 4) / 12) * 12;
    return clamp(Math.max(base, Math.min(min, max - visiblePitches + 1)), 0, 128 - visiblePitches);
  });
  const previousPitches = useRef(visiblePitches);
  useEffect(() => {
    const shift = Math.round((previousPitches.current - visiblePitches) / 2);
    previousPitches.current = visiblePitches;
    setLow(value => clamp(value + shift, 0, 128 - visiblePitches));
  }, [visiblePitches]);
  const [quantum, setQuantum] = useState(.25);
  const [cursor, setCursor] = useState(0), [message, setMessage] = useState('');
  const [marquee, setMarquee] = useState<{ from: Point; to: Point } | null>(null), [copying, setCopying] = useState(false);
  const gesture = useRef<Gesture | null>(null), wheelPitch = useRef(0);
  const viewSpan = Math.max(.015625, Math.min(span, MAX_NOTE_BEAT)), viewStart = clamp(start, 0, Math.max(0, MAX_NOTE_BEAT - viewSpan));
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
    setCursor(Math.min(MAX_NOTE_BEAT, Math.max(...next.slice(notes.length).map(n => n.beat + n.duration))));
  });
  const duplicate = () => { const source = selectedNotes(notes, selected); if (source.length) insert(source, Math.max(...source.map(n => n.beat + n.duration))); };
  const add = (beat: number, pitch: number) => {
    if (notes.length >= MAX_PATTERN_NOTES) { setMessage('Patterns support up to 1024 notes.'); return; }
    const at = clamp(snapBeat(beat, snap), 0, Math.max(0, MAX_NOTE_BEAT - .015625));
    put([...notes, { beat: at, duration: Math.min(snap || .25, MAX_NOTE_BEAT - at), note: clamp(Math.round(pitch), 0, 127), velocity: 100, channel: 0 }]);
    setSelection([notes.length]);
  };
  const moveSelection = (beats: number, pitch: number) => put(moveNotes(notes, selected, beats, pitch, length));
  const quantize = (durations = false) => put(quantizeNotes(notes, selected.length ? selected : notes.map((_, i) => i), quantum, durations));
  const drawGesture = (g: Gesture, at: Point, copy: boolean) => {
    g.at = at;
    if (!g.moved && Math.hypot(at.x - g.origin.x, at.y - g.origin.y) < 3) return;
    g.moved = true;
    if (g.kind === 'box') {
      const hits = notesInBox(g.original, g.origin.beat, at.beat, g.origin.pitch, at.pitch);
      setSelection([...new Set([...(g.additive ? g.selection : []), ...hits])]);
      setMarquee({ from: g.origin, to: at }); return;
    }
    if (g.kind === 'cursor') { setCursor(clamp(snapBeat(at.beat, snap), 0, MAX_NOTE_BEAT)); return; }
    if (g.kind === 'length') {
      change({ ...data, length: clamp(snapBeat(at.beat, snap), .015625, MAX_NOTE_BEAT) }); return;
    }
    if (g.kind === 'velocity') {
      put(changeVelocities(g.original, g.selection, (g.origin.y - at.y) / velocityHeight * 127)); return;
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
    if (cancel && g) { if (g.kind === 'cursor') setCursor(g.cursor); else if (g.kind === 'length') change({ ...data, length: g.length }); else if (g.kind !== 'box' && g.moved) put(g.original); setSelection(g.selection); }
    gesture.current = null; setMarquee(null); setCopying(false);
  };
  const wheel = useRef<(event: WheelEvent) => void>(() => {});
  wheel.current = event => {
    event.preventDefault();
    if (gesture.current) return;
    const unit = event.deltaMode === 1 ? 16 : event.deltaMode === 2 ? H : 1;
    const dy = event.deltaY * unit, dx = event.deltaX * unit;
    const position = svgPoint(ref.current!, event.clientX, event.clientY);
    if (event.ctrlKey || event.metaKey) {
      const anchor = clamp((position.x - left) / (right - left), 0, 1);
      const next = clamp(viewSpan * Math.exp(dy * .002), .25, MAX_NOTE_BEAT);
      setSpan(next); setStart(clamp(viewStart + anchor * (viewSpan - next), 0, MAX_NOTE_BEAT - next));
    } else if (event.shiftKey || Math.abs(dx) > Math.abs(dy) || position.y < top || position.y >= bottom) {
      setStart(clamp(viewStart + (dx || dy) / (right - left) * viewSpan, 0, Math.max(0, MAX_NOTE_BEAT - viewSpan)));
    } else {
      wheelPitch.current += dy;
      const steps = Math.trunc(wheelPitch.current / 40);
      if (steps) { setLow(value => clamp(value - steps, 0, 128 - visiblePitches)); wheelPitch.current -= steps * 40; }
    }
  };
  useEffect(() => {
    const svg = ref.current!, onWheel = (event: WheelEvent) => wheel.current(event);
    svg.addEventListener('wheel', onWheel, { passive: false });
    return () => svg.removeEventListener('wheel', onWheel);
  }, [ref]);
  const fitView = () => {
    const end = Math.max(length, ...notes.map(n => n.beat + n.duration));
    setStart(0); setSpan(Math.min(MAX_NOTE_BEAT, Math.max(1, end * 1.06)));
    if (notes.length) setLow(clamp(Math.round((Math.min(...notes.map(n => n.note)) + Math.max(...notes.map(n => n.note)) - visiblePitches + 1) / 2), 0, 128 - visiblePitches));
  };
  const zoomBy = (factor: number) => {
    const next = clamp(viewSpan * factor, .25, MAX_NOTE_BEAT);
    setSpan(next); setStart(clamp(viewStart + (viewSpan - next) / 2, 0, MAX_NOTE_BEAT - next));
  };
  const selectNote = (value: string) => {
    if (!value) { setSelection([]); return; }
    const index = Number(value), n = notes[index];
    setSelection([index]);
    if (n.beat < viewStart || n.beat >= viewStart + viewSpan) setStart(Math.max(0, n.beat - viewSpan / 4));
    if (n.note < low || n.note > high) setLow(clamp(n.note - Math.floor(visiblePitches / 2), 0, 128 - visiblePitches));
  };
  // Anchor the grid to musical beats, even when scrolling or zooming starts
  // the viewport between beats. Keep enough space for readable ruler labels.
  const grid = pianoGrid(viewStart, viewSpan, right - left, snap);

  return <>
    <div className="piano-toolbar" role="toolbar" aria-label="Pattern toolbar">
      {toolbarStart}
      <PatternMenu label="Quantize options" title="Quantize"><fieldset disabled={disabled} className="pattern-menu-fields">        <label>Quantize grid<select aria-label="Quantize grid" value={quantum} onChange={e => setQuantum(Number(e.target.value))}>{[[.0625, '1/64'], [.125, '1/32'], [.25, '1/16'], [.5, '1/8'], [1, '1/4'], [1/3, '1/8 triplet']].map(([v, label]) => <option key={v} value={v}>{label}</option>)}</select></label>
        <button type="button" disabled={!notes.length} title="Snap selected note starts, or all notes when none are selected (Q)" onClick={() => quantize()}>Quantize {selected.length ? 'selection' : 'all'}</button>
        <button type="button" disabled={!notes.length} title="Quantize note starts and durations (Shift Q)" onClick={() => quantize(true)}>+ lengths</button>
</fieldset></PatternMenu>
      <PatternMenu label="Note properties" title={<>Notes <small>{selected.length || notes.length}</small></>} wide>    <fieldset disabled={disabled} className="pattern-menu-fields piano-selection">
      <span className="piano-selection-count" role="status" aria-label="Note selection">{selected.length ? `${selected.length} ${selected.length === 1 ? 'note' : 'notes'} selected` : 'No notes selected'}</span>
      {selected.length <= 1 && <label>Selected note<select aria-label="Selected note" value={selected[0] ?? ''} onChange={e => selectNote(e.target.value)}><option value="">None</option>{notes.map((n, i) => <option key={i} value={i}>{noteName(n.note)} · Beat {Number(n.beat.toPrecision(5))}</option>)}</select></label>}
      {single && <><PatternField label="Note beat" value={single.beat} min={0} max={MAX_NOTE_BEAT - single.duration} onChange={beat => update({ beat })} /><PatternField label="Duration (beats)" value={single.duration} min={.000001} max={MAX_NOTE_BEAT - single.beat} onChange={duration => update({ duration })} /><PatternField label="MIDI note" value={single.note} min={0} max={127} step={1} onChange={pitch => update({ note: pitch })} /><PatternField label="Velocity" value={single.velocity} min={1} max={127} step={1} onChange={velocity => update({ velocity })} /><PatternField label="MIDI channel" value={single.channel + 1} min={1} max={16} step={1} onChange={channel => update({ channel: channel - 1 })} /></>}
      {selected.length > 1 && <><button type="button" onClick={() => moveSelection(0, -12)}>Octave down</button><button type="button" onClick={() => moveSelection(0, 12)}>Octave up</button><PatternField label="Selection velocity" value={Math.round(selectedNotes(notes, selected).reduce((sum, n) => sum + n.velocity, 0) / selected.length)} min={1} max={127} step={1} onChange={velocity => put(notes.map((n, i) => selected.includes(i) ? { ...n, velocity } : n))} /></>}
      <button type="button" disabled={notes.length >= MAX_PATTERN_NOTES} onClick={() => add(viewStart, clamp(60, low, high))}>Add note</button>
      <button type="button" disabled={!notes.length} onClick={() => setSelection(notes.map((_, i) => i))}>Select all notes</button>
      <button type="button" disabled={!selected.length || notes.length + selected.length > MAX_PATTERN_NOTES} onClick={duplicate}>{selected.length > 1 ? 'Duplicate notes' : 'Duplicate note'}</button>
      <button type="button" disabled={!selected.length} onClick={remove}>{selected.length > 1 ? 'Delete notes' : 'Delete note'}</button>
      <button type="button" disabled={!notes.length} onClick={() => { put([]); setSelection([]); }}>{lyrics ? 'Clear notes' : 'Clear pattern'}</button>
    </fieldset></PatternMenu>
      <button type="button" onClick={fitView} title="Fit pattern and notes in view (F)">Fit view</button>
      <PatternMenu label="Piano roll help" title="?">
        <div className="piano-help" id={`${clipId}-help`}>
          <strong>Navigate</strong><p>Wheel: scroll pitches<br />Shift-wheel / horizontal wheel: scroll time<br />Ctrl/Cmd-wheel: zoom at the pointer<br />Wheel over ruler or velocity lane: scroll time<br />Click or drag the ruler: place the edit cursor<br />F: fit view · + / −: zoom · Home: start<br />Page Up / Down: view an octave<br />Shift Page Up / Down: scroll time</p>
          <strong>Edit</strong><p>Double-click: draw · Drag empty space: select<br />Shift-click: toggle · Ctrl/Cmd-drag: copy<br />Drag END: pattern length · Drag bars: velocity<br />Arrows: move notes · Shift ↑ / ↓: octave<br />Q: quantize · Shift Q: quantize lengths too<br />Alt ↑ / ↓: velocity · Delete: remove<br />Ctrl/Cmd A / C / X / V / D: select all / copy / cut / paste at cursor / duplicate<br />Escape: cancel drag or clear selection<br />Ctrl/Cmd Z: undo</p>
          <output aria-label="Pitch range">{noteName(low)} – {noteName(high)}</output>
          <p>{notes.length} notes · {notes.filter(n => n.beat >= length).length} outside loop</p>
        </div>
      </PatternMenu>
      <span className="piano-toolbar-spacer" />
      {toolbarEnd}
    </div>
    <PianoOverview notes={notes} length={length} start={viewStart} span={viewSpan} low={low} high={high}
      pan={setStart} octave={delta => setLow(clamp(low + delta, 0, 128 - visiblePitches))} zoom={zoomBy} />
    <svg ref={ref} className={`pattern-canvas piano-roll${copying ? ' copying' : ''}`} viewBox={`0 0 ${W} ${H}`} role="application" aria-label="Piano roll editor" aria-describedby={`${clipId}-help`} aria-disabled={disabled} tabIndex={0} data-view-start={viewStart} data-view-span={viewSpan} data-low={low} data-high={high} data-cursor={cursor}
      onPointerDown={e => {
        if (disabled || e.button !== 0 || gesture.current) return;
        e.currentTarget.focus({ preventScroll: true });
        const target = e.target as SVGElement;
        const at = locate(e), id = target.getAttribute('data-note');
        if (target.hasAttribute('data-length')) {
          gesture.current = { kind: 'length', cursor, length, original: notes, selection: selected, anchor: -1, origin: at, at, moved: false, resize: false, copy: false, additive: false };
          e.currentTarget.setPointerCapture(e.pointerId); return;
        }
        if (target.hasAttribute('data-ruler')) {
          gesture.current = { kind: 'cursor', cursor, length, original: notes, selection: selected, anchor: -1, origin: at, at, moved: false, resize: false, copy: false, additive: false };
          setCursor(clamp(snapBeat(at.beat, snap), 0, MAX_NOTE_BEAT));
          e.currentTarget.setPointerCapture(e.pointerId); return;
        }
        if (id === null && (at.x < left || at.x > right || at.y < top || at.y > bottom)) return;
        const index = id === null ? -1 : Number(id);
        let targets = selected;
        if (index >= 0) {
          targets = e.shiftKey ? selected.includes(index) ? selected.filter(i => i !== index) : [...selected, index] : selected.includes(index) ? selected : [index];
          setSelection(targets);
          if (!targets.includes(index)) return;
        } else {
          if (!e.shiftKey) setSelection([]);
          setCursor(clamp(snapBeat(at.beat, snap), 0, MAX_NOTE_BEAT));
        }
        setMessage('');
        gesture.current = { kind: target.hasAttribute('data-velocity') ? 'velocity' : index >= 0 ? 'notes' : 'box', cursor, length, original: notes, selection: targets, anchor: index, origin: at, at, moved: false, resize: (e.target as SVGElement).getAttribute('data-resize') === 'true', copy: false, additive: e.shiftKey };
        e.currentTarget.setPointerCapture(e.pointerId);
      }}
      onPointerMove={e => { if (gesture.current && !disabled) drawGesture(gesture.current, locate(e), e.ctrlKey || e.metaKey); }}
      onPointerUp={e => { finish(); if (e.currentTarget.hasPointerCapture(e.pointerId)) e.currentTarget.releasePointerCapture(e.pointerId); }}
      onPointerCancel={() => finish(true)} onLostPointerCapture={() => { if (gesture.current) finish(true); }}
      onDoubleClick={e => { if (disabled || (e.target as SVGElement).hasAttribute('data-note')) return; const at = locate(e); if (at.x >= left && at.x <= right && at.y >= top && at.y <= bottom) add(at.beat, at.pitch); }}
      onKeyDown={e => {
        const modifier = e.ctrlKey || e.metaKey, key = e.key.toLowerCase(), g = gesture.current;
        if (g) {
          if (key === 'escape') { e.preventDefault(); e.stopPropagation(); finish(true); }
          else if (g.kind === 'notes' && (key === 'control' || key === 'meta')) { e.preventDefault(); drawGesture(g, g.at, true); }
          else if (modifier && ['z', 'y', 'd', 'c', 'v', 'x', 'a'].includes(key)) { e.preventDefault(); e.stopPropagation(); }
          return;
        }
        if (!modifier && key === 'f') fitView();
        else if (!modifier && key === 'home') setStart(0);
        else if (!modifier && ['+', '=', '-', '_'].includes(key)) zoomBy(key === '+' || key === '=' ? .5 : 2);
        else if (key === 'pageup' || key === 'pagedown') {
          if (e.shiftKey) setStart(clamp(viewStart + (key === 'pageup' ? -1 : 1) * viewSpan * .8, 0, MAX_NOTE_BEAT - viewSpan));
          else setLow(clamp(low + (key === 'pageup' ? 12 : -12), 0, 128 - visiblePitches));
        }
        else if (disabled) return;
        else if (modifier && key === 'a') setSelection(notes.map((_, i) => i));
        else if (modifier && (key === 'c' || key === 'x')) { if (selected.length) { clipboard = structuredClone(selectedNotes(notes, selected)); setMessage(`${clipboard.length} notes copied`); if (key === 'x') remove(); } }
        else if (modifier && key === 'v') insert(clipboard, clamp(snapBeat(cursor, snap), 0, MAX_NOTE_BEAT));
        else if (modifier && key === 'd') duplicate();
        else if (key === 'q' && !modifier) quantize(e.shiftKey);
        else if (e.altKey && (key === 'arrowup' || key === 'arrowdown')) put(changeVelocities(notes, selected, (key === 'arrowup' ? 1 : -1) * (e.shiftKey ? 10 : 1)));
        else if (key === 'escape' && selected.length) setSelection([]);
        else if (key === 'delete' || key === 'backspace') remove();
        else if (key === 'arrowleft' || key === 'arrowright') moveSelection((key === 'arrowleft' ? -1 : 1) * (snap || .01), 0);
        else if (key === 'arrowup' || key === 'arrowdown') moveSelection(0, (key === 'arrowup' ? 1 : -1) * (e.shiftKey ? 12 : 1));
        else return;
        e.preventDefault(); e.stopPropagation();
      }}
      onKeyUp={e => { const g = gesture.current; if (g?.kind === 'notes' && ['Control', 'Meta'].includes(e.key)) drawGesture(g, g.at, e.ctrlKey || e.metaKey); }}>
      <defs><clipPath id={clipId}><rect x={left} y={top} width={right - left} height={bottom - top} /></clipPath><clipPath id={`${clipId}-velocity`}><rect x={left} y={velocityTop - 5} width={right - left} height={velocityHeight + 10} /></clipPath></defs>
      {Array.from({ length: visiblePitches }, (_, i) => { const pitch = high - i, black = [1, 3, 6, 8, 10].includes(pitch % 12); return <g key={pitch}><rect className={black ? 'piano-row black' : 'piano-row'} x={left} y={y(pitch)} width={right - left} height={rowHeight} /><rect className={black ? 'piano-key black' : 'piano-key'} x={0} y={y(pitch)} width={left - 1} height={rowHeight} /><text x={left - 9} y={y(pitch) + rowHeight * .76} textAnchor="end">{noteName(pitch)}</text></g>; })}
      <rect data-ruler="true" className="piano-ruler" x={left} y={0} width={right - left} height={top}><title>Click to place the edit cursor · scroll time · Ctrl/Cmd-scroll to zoom</title></rect>
      {grid.subdivisions.filter(beat => Math.abs(beat - Math.round(beat)) > 1e-8).map(beat => <path key={`sub-${beat}`} className="curve-grid" d={`M${x(beat)} ${top}V${bottom}`} />)}
      {grid.beats.map(beat => <path key={`beat-${beat}`} className="beat-line" data-beat={beat} d={`M${x(beat)} ${top}V${bottom}`} />)}
      {grid.labels.map(beat => <text key={`label-${beat}`} className="piano-ruler-label" x={x(beat)} y={15} textAnchor="middle">{Number(beat.toPrecision(8))}</text>)}
      <g clipPath={`url(#${clipId})`}>
        {length < viewStart + viewSpan && <rect className="piano-outside" x={Math.max(left, x(length))} y={top} width={Math.max(0, right - Math.max(left, x(length)))} height={bottom - top} />}
        <path className="piano-insertion" d={`M${x(cursor)} ${top}V${bottom}`} />
        {notes.map((n, i) => n.beat + n.duration < viewStart || n.beat > viewStart + viewSpan || n.note < low || n.note > high ? null : <g key={i}>
          <rect data-note={i} x={x(n.beat)} y={y(n.note) + 1} width={Math.max(4, n.duration / viewSpan * (right - left))} height={rowHeight - 2} rx={2} className={`piano-note${selected.includes(i) ? ' active' : ''}${n.beat >= length ? ' outside' : ''}`} fillOpacity={.45 + n.velocity / 127 * .55}><title>{noteName(n.note)} · beat {n.beat} · {n.duration} beats · velocity {n.velocity}</title></rect>
          {n.duration / viewSpan * (right - left) > 12 && <rect data-note={i} data-resize="true" x={x(n.beat + n.duration) - 7} y={y(n.note) + 2} width={6} height={rowHeight - 4} className="note-resize" />}
        </g>)}
        {marquee && <rect className="piano-marquee" x={Math.min(marquee.from.x, marquee.to.x)} y={Math.min(marquee.from.y, marquee.to.y)} width={Math.abs(marquee.to.x - marquee.from.x)} height={Math.abs(marquee.to.y - marquee.from.y)} />}
      </g>
      <g className="piano-velocity-lane" role="group" aria-label="Velocity editor">
        <text x={10} y={bottom + 23}>VELOCITY</text>
        <text x={left} y={bottom + 23}>Drag bars to shape dynamics · selected notes move together</text>
        <text x={left - 10} y={velocityTop + 6} textAnchor="end">127</text><text x={left - 10} y={velocityBottom} textAnchor="end">1</text>
        <rect className="velocity-background" x={left} y={velocityTop} width={right - left} height={velocityHeight} />
        {[0, .5, 1].map(v => <path key={v} className="curve-grid" d={`M${left} ${velocityBottom - v * velocityHeight}H${right}`} />)}
        <g clipPath={`url(#${clipId}-velocity)`}>
          {grid.beats.map(beat => <path key={beat} className="curve-grid" d={`M${x(beat)} ${velocityTop}V${velocityBottom}`} />)}
          {length < viewStart + viewSpan && <rect className="piano-outside" x={Math.max(left, x(length))} y={velocityTop} width={Math.max(0, right - Math.max(left, x(length)))} height={velocityHeight} />}
          {notes.map((n, i) => {
            if (n.beat < viewStart || n.beat > viewStart + viewSpan) return null;
            const offset = notes.slice(0, i).filter(other => other.beat === n.beat).length * 9;
            const vx = x(n.beat) + offset + 4, vy = velocityBottom - n.velocity / 127 * velocityHeight;
            return <g key={i} className={`velocity-note${selected.includes(i) ? ' active' : ''}${n.beat >= length ? ' outside' : ''}`}>
              <rect x={vx - 3} y={vy} width={6} height={velocityBottom - vy} rx={2} />
              <circle cx={vx} cy={vy} r={4} />
              <rect className="velocity-hit" data-note={i} data-velocity="true" x={vx - 4.5} y={velocityTop - 5} width={9} height={velocityHeight + 10}><title>{noteName(n.note)} · velocity {n.velocity}</title></rect>
            </g>;
          })}
        </g>
      </g>
      <g clipPath={`url(#${clipId}-playback)`}>
        <clipPath id={`${clipId}-playback`}><rect x={left} y={top} width={right - left} height={velocityBottom - top} /></clipPath>
        <PatternPlayhead x={x} top={top} bottom={velocityBottom} />
      </g>
      {cursor >= viewStart && cursor <= viewStart + viewSpan && <path className="piano-cursor-head" d={`M${x(cursor) - 4} 17H${x(cursor) + 4}L${x(cursor)} 23Z`} />}
      {length >= viewStart && length <= viewStart + viewSpan && <g className="piano-loop-end">
        <path d={`M${x(length)} 22V${velocityBottom}`} />
        <rect data-length="true" x={x(length) - 8} y={2} width={16} height={20} rx={3}><title>Drag to change pattern length</title></rect>
        <text x={x(length) - 12} y={14} textAnchor="end">END</text>
      </g>}
    </svg>
    {lyrics?.({ start: viewStart, span: viewSpan, left, right: W - right, pan: setStart })}
    {message && <p className="piano-message" role="status">{message}</p>}
  </>;
}
