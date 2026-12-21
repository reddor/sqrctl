import { Fragment, memo, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { useEditor } from '../editor/store';
import { bankFor, clipDropBeat, clipDropPreview, PATTERN_MIME, placeClipOperations, placeClipSelection, trimClip, updateClipOperations, type ArrangementClip, type ClipSelection, type MusicalPattern, type PatternDrag } from '../editor/sequencing';
import { laneLabelWidth, timelineZoom, zoomTimelineAt } from '../editor/timeline';
import { InlineAutomationEditor } from './InlineAutomationEditor';
import { WavePreview } from './WavePreview';
import type { WaveTarget } from '../editor/waves';
import { PatternMenu } from './PatternMenu';
import type { EngineDocument, EngineNode } from '../editor/types';

export type ClipAction = 'delete' | 'duplicate' | 'nudge';
type Position = { x: number; y: number };
type Box = { origin: Position; at: Position; selection: ClipSelection[]; previous: ClipSelection[] };
const same = (a: ClipSelection, b: ClipSelection) => a.nodeId === b.nodeId && a.clipId === b.clipId;
type DropPreview = { nodeId: string; beat: number; length: number; error?: string };
type Trim = { nodeId: string; original: ArrangementClip; next: ArrangementClip; edge: 'start' | 'end'; x: number };

const ClipPreview = memo(function ClipPreview({ pattern, clip }: { pattern: MusicalPattern; clip: ArrangementClip }) {
  if (pattern.asset) return <WavePreview pattern={pattern} clip={clip} />;
  const offset = clip.offset ?? 0, length = pattern.length;
  const origin = clip.loop === false ? -offset : -(offset % length);
  const cycles = clip.loop === false ? 1 : Math.min(32, Math.ceil((clip.length - origin) / length));
  const notes = (pattern.notes ?? pattern.syllables?.map(s => ({ ...s, note: s.note ?? 48 })) ?? []).filter(n => n.beat < length), points = pattern.points ?? [];
  const pitches = notes.map(n => n.note), low = Math.min(48, ...pitches), high = Math.max(low + 12, ...pitches);
  const [min, max] = points.reduce(([low, high], p) => p.values.reduce(([a, b], v) => [Math.min(a, v), Math.max(b, v)], [low, high]), [0, 1]);
  return <svg className="arrangement-preview" viewBox={`0 0 ${clip.length} 100`} preserveAspectRatio="none" aria-hidden="true">
    {Array.from({ length: cycles }, (_, cycle) => {
      const start = origin + cycle * length;
      return <g key={cycle}>
        {start > 0 && <path d={`M${start} 0V100`} className="clip-loop-line" vectorEffect="non-scaling-stroke" />}
        {notes.slice(0, 256).map((note, i) => <rect key={i} x={start + note.beat} y={80 - (note.note - low) / (high - low) * 65} width={Math.min(note.duration, length - note.beat)} height={8} />)}
        {points[0]?.values.slice(0, 4).map((_, channel) => {
          let d = '';
          const stride = Math.max(1, Math.ceil(points.length / 256));
          for (let i = 0; i < points.length; i++) {
            if (i % stride && i !== points.length - 1) continue;
            const point = points[i], x = start + point.beat, y = 90 - (point.values[channel] - min) / (max - min) * 80;
            d += !d ? `M${x} ${y}` : pattern.interpolation === 'hold' ? `H${x}V${y}` : `L${x} ${y}`;
          }
          return <path key={channel} d={`${d}H${start + length}`} fill="none" vectorEffect="non-scaling-stroke" />;
        })}
      </g>;
    })}
  </svg>;
});

export function ArrangementTimeline({ document, lanes, beat, beats, zoom, setZoom, setWidth, snap, recording, quantization, selected, select, editSelection, dragRef, renderLaneName, reveal, chooseWave, waveDrop }: {
  waveDrop: WaveTarget | null;
  chooseWave: (target: WaveTarget) => void;
  reveal: { nodeId?: string; beat?: number } | null;
  document: EngineDocument; lanes: EngineNode[]; beat: number; beats: number; zoom: number; setZoom: (zoom: number) => void; setWidth: (width: number) => void; snap: number; recording: boolean; quantization: number;
  selected: ClipSelection[]; select: (selection: ClipSelection[], pattern?: PatternDrag) => void;
  editSelection: (action: ClipAction, targets: ClipSelection[], delta?: number) => void;
  dragRef: React.MutableRefObject<PatternDrag | null>; renderLaneName: (node: EngineNode) => React.ReactNode;
}) {
  const status = useEditor(s => s.engineStatus), connected = useEditor(s => s.connected), busy = useEditor(s => s.sequenceBusy);
  const target = useEditor(s => s.recordingTarget), armed = useEditor(s => s.recordArmed);
  const importing = useEditor(s => s.importingSample);
  const pending = status?.sequencing?.take?.state === 'pending';
  const locked = recording || !connected || busy;
  const [preview, setPreview] = useState<DropPreview[]>([]), [trim, setTrim] = useState<Trim | null>(null);
  const [box, setBox] = useState<Box | null>(null), boxRef = useRef<Box | null>(null);
  const [expanded, setExpanded] = useState<Record<string, string | undefined>>({});
  const [opened, setOpened] = useState<Record<string, string[]>>({});
  const revealCurve = useRef<string | null>(null);
  const [width, measureWidth] = useState(0);
  const labelWidth = laneLabelWidth(width);
  const scroll = useRef<HTMLDivElement>(null);
  const wheel = useRef<(event: WheelEvent) => void>(() => {}), zoomAnchor = useRef<number | null>(null), previousZoom = useRef(zoom);
  const trimRef = useRef<Trim | null>(null);
  const grabRef = useRef<{ clipId: string; beat: number } | null>(null);
  const rulerStride = Math.max(4, 4 * 2 ** Math.ceil(Math.log2(Math.max(60 / zoom, beats / 4096) / 4)));
  const clipBounds = (clip: ArrangementClip, gap = false) => {
    const width = clip.length * zoom;
    return {
      left: Math.min(clip.beat * zoom, Math.max(0, beats * zoom - 2)),
      width: Math.max(2, gap ? width - Math.min(2, width / 4) : width),
    };
  };
  const report = (fn: () => void) => { try { fn(); } catch (error) { useEditor.getState().reportError(error); } };
  const dropAt = (event: React.DragEvent, drag: PatternDrag) => clipDropBeat((event.clientX - event.currentTarget.getBoundingClientRect().left) / zoom, drag.grabBeat, snap);
  const endTrim = (cancel = false) => {
    const current = trimRef.current; trimRef.current = null; setTrim(null);
    if (!current || cancel || locked || JSON.stringify(current.original) === JSON.stringify(current.next)) return;
    const node = useEditor.getState().document?.nodes.find(n => n.id === current.nodeId);
    if (node) report(() => void useEditor.getState().sequenceEdit(updateClipOperations(node, current.original.id, current.next), 'Trim arrangement clip'));
  };
  const editPattern = (node: EngineNode, clip: ArrangementClip) => {
    if (node.type !== 'automation') { useEditor.getState().openPattern(node.id, clip.pattern); return; }
    // Keep a draft per source, but anchor the editor to the exact placement opened.
    revealCurve.current = node.id;
    setOpened(old => ({ ...old, [node.id]: [...new Set([...(old[node.id] ?? []), clip.pattern])] }));
    setExpanded(old => ({ ...old, [node.id]: old[node.id] === clip.id ? undefined : clip.id }));
  };
  useEffect(() => {
    const element = scroll.current!;
    const resize = new ResizeObserver(() => {
      if (element.clientWidth) { measureWidth(element.clientWidth); setWidth(element.clientWidth); }
    });
    resize.observe(element);
    const onWheel = (event: WheelEvent) => wheel.current(event);
    element.addEventListener('wheel', onWheel, { passive: false });
    return () => { resize.disconnect(); element.removeEventListener('wheel', onWheel); };
  }, [setWidth]);
  useLayoutEffect(() => {
    const element = scroll.current!;
    if (previousZoom.current !== zoom) {
      element.scrollLeft = zoomAnchor.current ?? element.scrollLeft * zoom / previousZoom.current;
      previousZoom.current = zoom; zoomAnchor.current = null;
    }
  }, [zoom]);
  useLayoutEffect(() => {
    const nodeId = revealCurve.current;
    revealCurve.current = null;
    if (!nodeId || !expanded[nodeId]) return;
    const element = scroll.current!;
    const curve = element.querySelector<SVGSVGElement>(`[data-curve-lane="${CSS.escape(nodeId)}"]:not([hidden]) .automation-canvas`);
    if (!curve) return;
    const view = element.getBoundingClientRect(), box = curve.getBoundingClientRect();
    if (box.left >= view.right || box.right <= view.left + labelWidth) element.scrollLeft += box.left - view.left - labelWidth;
    if (box.bottom > view.bottom) element.scrollTop += box.bottom - view.bottom;
  }, [expanded, labelWidth]);
  useLayoutEffect(() => {
    if (!reveal) return;
    const element = scroll.current!;
    if (reveal.nodeId) {
      const lane = element.querySelector<HTMLElement>(`[data-lane="${CSS.escape(reveal.nodeId)}"]`);
      lane?.previousElementSibling?.scrollIntoView({ block: 'nearest', inline: 'nearest' });
    }
    if (reveal.beat !== undefined) element.scrollLeft = reveal.beat * zoom - (width - labelWidth) * .25;
  }, [reveal]);
  wheel.current = event => {
    if ((!event.ctrlKey && !event.metaKey) || event.shiftKey || Math.abs(event.deltaX) > Math.abs(event.deltaY)) return;
    if ((event.target as Element).closest('.automation-controls, .automation-scale, .arrangement-label, .pattern-menu')) return;
    event.preventDefault();
    if (trimRef.current || boxRef.current || dragRef.current || (event.target as Element).closest('.automation-canvas:active')) return;
    const element = scroll.current!, unit = event.deltaMode === 1 ? 16 : event.deltaMode === 2 ? element.clientHeight : 1;
    const next = timelineZoom(zoom * Math.exp(-event.deltaY * unit * .002), beats, width);
    if (next === zoom) { zoomAnchor.current = null; return; }
    zoomAnchor.current = zoomTimelineAt(zoom, next, element.scrollLeft, event.clientX - element.getBoundingClientRect().left, labelWidth);
    setZoom(next);
  };
  const position = (event: React.PointerEvent): Position => {
    const element = scroll.current!, rect = element.getBoundingClientRect();
    return { x: event.clientX - rect.left + element.scrollLeft, y: event.clientY - rect.top + element.scrollTop };
  };
  const finishBox = (cancel = false) => {
    if (cancel && boxRef.current) select(boxRef.current.previous);
    boxRef.current = null; setBox(null);
  };
  return <div ref={scroll} className="timeline-scroll" tabIndex={0} aria-label="Arrangement timeline"
    onDragEnd={() => { dragRef.current = null; setPreview([]); }}
    onPointerDown={e => {
      if (e.button !== 0 || e.pointerType === 'touch' || !(e.target as Element).classList.contains('arrangement-track')) return;
      e.preventDefault(); e.currentTarget.focus({ preventScroll: true });
      const at = position(e), initial = e.shiftKey || e.ctrlKey || e.metaKey ? selected : [];
      boxRef.current = { origin: at, at, selection: initial, previous: selected }; setBox(boxRef.current); select(initial);
      e.currentTarget.setPointerCapture(e.pointerId);
    }}
    onPointerMove={e => {
      if (!boxRef.current) return;
      const next = { ...boxRef.current, at: position(e) }, bounds = scroll.current!.getBoundingClientRect();
      const left = Math.min(next.origin.x, next.at.x), right = Math.max(next.origin.x, next.at.x), top = Math.min(next.origin.y, next.at.y), bottom = Math.max(next.origin.y, next.at.y);
      const hits = [...scroll.current!.querySelectorAll<HTMLElement>('.arrangement-clip')].filter(element => {
        const rect = element.getBoundingClientRect(), x = rect.left - bounds.left + scroll.current!.scrollLeft, y = rect.top - bounds.top + scroll.current!.scrollTop;
        return x < right && x + rect.width > left && y < bottom && y + rect.height > top;
      }).map(element => ({ nodeId: element.dataset.node!, clipId: element.dataset.clip! }));
      select([...next.selection, ...hits.filter(hit => !next.selection.some(s => same(s, hit)))]); setBox(next);
    }}
    onPointerUp={e => { if (boxRef.current) { finishBox(); if (e.currentTarget.hasPointerCapture(e.pointerId)) e.currentTarget.releasePointerCapture(e.pointerId); } }}
    onPointerCancel={() => finishBox(true)} onLostPointerCapture={() => finishBox(true)}
    onKeyDown={e => {
      if ((e.target as Element).closest('input, select, textarea, .inline-automation, .pattern-menu')) return;
      const key = e.key.toLowerCase(), modifier = e.ctrlKey || e.metaKey;
      const clip = (e.target as Element).closest<HTMLElement>('.arrangement-clip');
      const focused = clip ? { nodeId: clip.dataset.node!, clipId: clip.dataset.clip! } : undefined;
      const targets = focused && !selected.some(s => same(s, focused)) ? [focused] : selected;
      if (modifier && key === 'a') select(lanes.flatMap(n => bankFor(n).clips.map(c => ({ nodeId: n.id, clipId: c.id }))));
      else if (key === 'escape') { if (boxRef.current) finishBox(true); else { endTrim(true); select([]); } }
      else if (!locked && targets.length && (key === 'delete' || key === 'backspace')) editSelection('delete', targets);
      else if (!locked && targets.length && modifier && key === 'd') editSelection('duplicate', targets);
      else if (!locked && targets.length && (key === 'arrowleft' || key === 'arrowright')) editSelection('nudge', targets, (key === 'arrowleft' ? -1 : 1) * (snap || .25) * (e.shiftKey ? 4 : 1));
      else return;
      e.preventDefault(); e.stopPropagation();
    }}>
    <div className="arrangement" style={{
      width: labelWidth + beats * zoom, '--lane-width': `${labelWidth}px`, '--track-width': `${beats * zoom}px`,
      '--bar-step': `${zoom * rulerStride}px`, '--beat-step': `${zoom >= 6 ? zoom : zoom * rulerStride}px`,
      '--snap-step': snap > 0 && snap < 1 && zoom * snap >= 6 ? `${zoom * snap}px` : 'var(--beat-step)',
    } as React.CSSProperties}>
      <div className="arrangement-ruler"><div className="ruler-label">Bars · 4/4
        <PatternMenu label="Timeline shortcuts" title="?">
          <div className="piano-help">
            <strong>Navigate</strong>
            <p>Scroll through lanes. Ctrl/Cmd-scroll to zoom at the pointer. Shift-scroll or swipe to pan. Select a bar to seek, or use Locate to find the playhead.</p>
            <strong>Record MIDI</strong>
            <p>Click ● on a MIDI lane to start at the next bar. Click ■ to save a pattern and clip. If the recording overlaps a clip, it goes in the next free bar.</p>
            <strong>Select</strong>
            <p>Drag on empty space to select clips. Shift-click or Ctrl/Cmd-click to toggle a clip. Ctrl/Cmd A selects all.</p>
            <strong>Edit</strong>
            <p>Drag clips to move them or Ctrl/Cmd-drag to copy. Drag an edge to trim. Drop a WAV to add audio. Double-click to edit the source pattern.</p>
            <p>← / → &nbsp; Nudge by the snap interval<br />Ctrl/Cmd D &nbsp; Duplicate<br />Delete &nbsp; Remove clips<br />Ctrl/Cmd Z &nbsp; Undo</p>
          </div>
        </PatternMenu>
      </div><div style={{ width: beats * zoom }}>{Array.from({ length: Math.ceil(beats / rulerStride) }, (_, i) => <button key={i} style={{ left: i * rulerStride * zoom, width: zoom * rulerStride }} aria-label={`Seek to bar ${i * rulerStride / 4 + 1}`} onClick={() => void useEditor.getState().seek(i * rulerStride)}>{i * rulerStride / 4 + 1}</button>)}</div></div>
      {lanes.map(node => {
        const data = bankFor(node), live = status?.sequencing?.lanes[node.id]?.mode;
        const recordingHere = recording && target?.arrange && target.nodeId === node.id;
        const recordLabel = recordingHere ? pending ? 'Cancel queued recording' : 'Finish recording' : 'Record MIDI';
        const wave = node.type === 'sequencer.wave';
        const activeClip = expanded[node.id] ? data.clips.find(c => c.id === expanded[node.id]) : undefined;
        const expandClip = node.type === 'automation' ? activeClip ?? data.clips.find(c => selected.some(s => s.nodeId === node.id && s.clipId === c.id)) ?? data.clips[0] : undefined;
        return <Fragment key={node.id}><div className={`arrangement-row ${node.type === 'automation' ? 'automation-lane' : wave ? 'wave-lane' : ''}`}>
          <div className="arrangement-label" data-wave-target={wave ? node.id : undefined}>
            {renderLaneName(node)}
            {node.type === 'sequencer' && <button className="midi-record" aria-pressed={!!recordingHere}
              aria-label={`${recordLabel} on ${node.name || node.id} in Arrange`}
              title={recordingHere ? pending ? 'Next bar · click to cancel' : 'Finish recording and save the clip'
                : 'Record a new MIDI pattern at the next bar · places the clip in the next gap if occupied'}
              disabled={recordingHere ? busy || !connected : locked || armed || importing}
              onClick={() => void (recordingHere ? useEditor.getState().finishRecording() : useEditor.getState().recordOnTimeline(node.id))}>
              {recordingHere ? pending ? '◷' : '■' : '●'}
            </button>}
            {node.type === 'automation' && data.patterns.length > 0 && <button className="automation-expand"
              aria-label={`${activeClip ? 'Collapse' : expandClip ? 'Expand' : 'Edit'} automation lane ${node.name || node.id}`} aria-expanded={!!activeClip}
              onClick={() => expandClip ? editPattern(node, expandClip) : useEditor.getState().openPattern(node.id, data.patterns[0].id)}>{activeClip ? '▴' : expandClip ? '▾' : 'Edit'}</button>}
            {!!live && !recordingHere && <button aria-label={`Return ${node.name || node.id} to arrangement`} onClick={() => void useEditor.getState().launchPatterns([{ nodeId: node.id, action: 'return' }], quantization)}>{live === 1 ? 'Live' : 'Stopped'} ↩</button>}
          </div>
          <div className={`arrangement-track timeline-grid ${live ? 'overridden' : ''}`} data-lane={node.id} data-wave-target={wave ? node.id : ''} style={{ width: beats * zoom }}
            onDragLeave={e => { if (!e.currentTarget.contains(e.relatedTarget as Node | null)) setPreview([]); }}
            onDragOver={e => {
              if (locked || !e.dataTransfer.types.includes(PATTERN_MIME)) return;
              e.preventDefault(); const drag = dragRef.current; if (!drag) return;
              const at = dropAt(e, drag), copy = e.ctrlKey || e.metaKey;
              try {
                const clips = drag.clipId && drag.clips?.length ? placeClipSelection(document, drag.clips, { nodeId: drag.nodeId, clipId: drag.clipId }, node.id, at, copy).placed : [{ nodeId: node.id, clip: clipDropPreview(document, drag, node.id, at, copy) }];
                setPreview(clips.map(({ nodeId, clip }) => ({ nodeId, beat: clip.beat, length: clip.length }))); e.dataTransfer.dropEffect = copy ? 'copy' : 'move';
              } catch (error) { setPreview([{ nodeId: node.id, beat: at, length: 1, error: (error as Error).message }]); e.dataTransfer.dropEffect = 'none'; }
            }}
            onDrop={e => {
              e.preventDefault(); setPreview([]);
              if (locked) return;
              report(() => {
                const drag = JSON.parse(e.dataTransfer.getData(PATTERN_MIME)) as PatternDrag, copy = e.ctrlKey || e.metaKey;
                const group = drag.clipId && drag.clips?.length ? placeClipSelection(document, drag.clips, { nodeId: drag.nodeId, clipId: drag.clipId }, node.id, dropAt(e, drag), copy) : undefined;
                const operations = group?.operations ?? placeClipOperations(document, drag, node.id, dropAt(e, drag), copy);
                const target = operations.find(op => op.op === 'node.data' && op.id === node.id);
                const clips = target?.op === 'node.data' ? target.data.clips as ArrangementClip[] : [];
                const placed = clips.find(c => !data.clips.some(old => JSON.stringify(old) === JSON.stringify(c)));
                void useEditor.getState().sequenceEdit(operations, copy ? 'Copy arrangement clips' : 'Move arrangement clips').then(ok => { if (ok) select(group?.selection ?? (placed ? [{ nodeId: node.id, clipId: placed.id }] : []), placed ? { nodeId: node.id, patternId: placed.pattern } : undefined); });
              });
              dragRef.current = null;
            }}>
            {wave && !data.clips.length && <button disabled={locked} className="wave-choose" onClick={() => chooseWave({ nodeId: node.id, beat: 0 })}>Drop a WAV or choose a file</button>}
            {waveDrop?.beat !== undefined && waveDrop.nodeId === node.id && <span className="wave-insert" style={{ left: waveDrop.beat * zoom }} />}
            {data.clips.map(original => {
              const clip = trim?.nodeId === node.id && trim.original.id === original.id ? trim.next : original;
              const pattern = data.patterns.find(p => p.id === clip.pattern), target = { nodeId: node.id, clipId: clip.id }, isSelected = selected.some(s => same(s, target));
              const choose = (additive = false) => select(additive ? isSelected ? selected.filter(s => !same(s, target)) : [...selected, target] : [target], { nodeId: node.id, patternId: clip.pattern });
              return <button key={clip.id} data-node={node.id} data-clip={clip.id} className={`arrangement-clip ${isSelected ? 'selected' : ''}`} draggable={!locked && !trim} aria-pressed={isSelected}
                aria-label={`${pattern?.name ?? 'Missing pattern'}, beat ${clip.beat}, length ${clip.length}`} title={`${pattern?.name} · beat ${Number(clip.beat.toFixed(3))} · ${Number(clip.length.toFixed(3))} beats`}
                aria-expanded={node.type === 'automation' ? activeClip?.id === clip.id : undefined}
                style={{ ...clipBounds(clip, node.type !== 'automation'), paddingInline: clip.length * zoom < 24 ? 0 : 8 }}
                onPointerDown={e => { grabRef.current = { clipId: clip.id, beat: (e.clientX - e.currentTarget.getBoundingClientRect().left) / zoom }; }}
                onDragStart={e => { const targets = isSelected ? selected : [target]; const drag = { nodeId: node.id, patternId: clip.pattern, clipId: clip.id, grabBeat: grabRef.current?.clipId === clip.id ? grabRef.current.beat : 0, clips: targets }; dragRef.current = drag; e.dataTransfer.setData(PATTERN_MIME, JSON.stringify(drag)); e.dataTransfer.effectAllowed = 'copyMove'; select(targets, { nodeId: node.id, patternId: clip.pattern }); }}
                onClick={e => choose(e.shiftKey || e.ctrlKey || e.metaKey)} onDoubleClick={() => editPattern(node, clip)}
                onKeyDown={e => { if (e.key === 'Enter') { e.preventDefault(); e.stopPropagation(); editPattern(node, clip); } }}>
                <span className="arrangement-clip-name">{pattern?.name}</span><span className="arrangement-loop">{clip.loop !== false ? '↻' : ''}</span>
                {pattern && <ClipPreview pattern={pattern} clip={clip} />}
                {clip.length * zoom > 16 && (['start', 'end'] as const).map(edge => <span key={edge} className={`clip-trim clip-trim-${edge}`} title={`Drag to trim ${edge}`} draggable={false}
                  onPointerDown={e => {
                    if (locked || e.button !== 0) return;
                    e.preventDefault(); e.stopPropagation(); choose(); e.currentTarget.setPointerCapture(e.pointerId);
                    const next = { nodeId: node.id, original, next: original, edge, x: e.clientX }; trimRef.current = next; setTrim(next);
                  }}
                  onPointerMove={e => {
                    const current = trimRef.current; if (!current || !pattern) return;
                    const at = current.original.beat + (edge === 'end' ? current.original.length : 0) + (e.clientX - current.x) / zoom;
                    const next = { ...current, next: trimClip(current.original, edge, at, snap, pattern.length, data.clips) }; trimRef.current = next; setTrim(next);
                  }}
                  onPointerUp={e => { endTrim(); if (e.currentTarget.hasPointerCapture(e.pointerId)) e.currentTarget.releasePointerCapture(e.pointerId); }}
                  onPointerCancel={() => endTrim(true)} onLostPointerCapture={() => endTrim(true)} />)}
              </button>;
            })}
            {preview.filter(p => p.nodeId === node.id).map((p, i) => <div key={i} className={`arrangement-drop-preview ${p.error ? 'invalid' : ''}`} style={{ left: p.beat * zoom, width: Math.max(2, p.length * zoom - 2) }}><span>{p.error ?? `Beat ${Number(p.beat.toFixed(3))}`}</span></div>)}
            <span className="arrangement-playhead" style={{ left: beat * zoom }} />
          </div>
        </div>
        {opened[node.id] && data.patterns.filter(p => p.id === activeClip?.pattern || opened[node.id].includes(p.id)).map(pattern => {
          const id = pattern.id;
          const anchor = activeClip?.pattern === id ? activeClip : data.clips.find(c => c.pattern === id);
          const clip = trim?.nodeId === node.id && trim.original.id === anchor?.id ? trim.next : anchor;
          return clip && <div key={id} className="automation-lane-expansion" data-curve-lane={node.id} hidden={activeClip?.pattern !== id}>
            <InlineAutomationEditor key={`${node.incarnation}:${id}`} node={node} pattern={pattern} clip={clip} bounds={clipBounds(clip)} snap={snap} disabled={locked} close={() => setExpanded(old => ({ ...old, [node.id]: undefined }))} />
          </div>;
        })}</Fragment>;
      })}
      <div className="arrangement-row wave-destination">
        <div className="arrangement-label">＋ Wave</div>
        <div className="arrangement-track" data-wave-target="" style={{ width: beats * zoom }}>
          <button className="wave-choose" disabled={locked} onClick={() => chooseWave({ beat: 0 })}>Drop a WAV or choose a file to create a lane</button>
          {waveDrop?.beat !== undefined && !waveDrop.nodeId && <span className="wave-insert" style={{ left: waveDrop.beat * zoom }} />}
        </div>
      </div>
    </div>
    {box && <div className="arrangement-marquee" style={{ left: Math.min(box.origin.x, box.at.x), top: Math.min(box.origin.y, box.at.y), width: Math.abs(box.at.x - box.origin.x), height: Math.abs(box.at.y - box.origin.y) }} />}
  </div>;
}
