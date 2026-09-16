import { memo, useRef, useState } from 'react';
import { useEditor } from '../editor/store';
import { bankFor, clipDropBeat, clipDropPreview, PATTERN_MIME, placeClipOperations, trimClip, updateClipOperations, type ArrangementClip, type MusicalPattern, type PatternDrag } from '../editor/sequencing';
import type { EngineDocument, EngineNode } from '../editor/types';

export type ClipSelection = { nodeId: string; clipId: string };
type DropPreview = { nodeId: string; beat: number; length: number; error?: string };
type Trim = { nodeId: string; original: ArrangementClip; next: ArrangementClip; edge: 'start' | 'end'; x: number };

const ClipPreview = memo(function ClipPreview({ pattern, clip }: { pattern: MusicalPattern; clip: ArrangementClip }) {
  const offset = clip.offset ?? 0, length = pattern.length;
  const origin = clip.loop === false ? -offset : -(offset % length);
  const cycles = clip.loop === false ? 1 : Math.min(32, Math.ceil((clip.length - origin) / length));
  const notes = pattern.notes ?? [], points = pattern.points ?? [];
  const pitches = notes.map(n => n.note), low = Math.min(48, ...pitches), high = Math.max(low + 12, ...pitches);
  const [min, max] = points.reduce(([low, high], p) => p.values.reduce(([a, b], v) => [Math.min(a, v), Math.max(b, v)], [low, high]), [0, 1]);
  return <svg className="arrangement-preview" viewBox={`0 0 ${clip.length} 100`} preserveAspectRatio="none" aria-hidden="true">
    {Array.from({ length: cycles }, (_, cycle) => {
      const start = origin + cycle * length;
      return <g key={cycle}>
        {start > 0 && <path d={`M${start} 0V100`} className="clip-loop-line" vectorEffect="non-scaling-stroke" />}
        {notes.slice(0, 256).map((note, i) => <rect key={i} x={start + note.beat} y={80 - (note.note - low) / (high - low) * 65} width={note.duration} height={8} />)}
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

export function ArrangementTimeline({ document, lanes, beat, beats, zoom, snap, recording, quantization, selected, select, dragRef, reveal }: {
  document: EngineDocument; lanes: EngineNode[]; beat: number; beats: number; zoom: number; snap: number; recording: boolean; quantization: number;
  selected: ClipSelection | null; select: (selection: ClipSelection | null, pattern?: PatternDrag) => void;
  dragRef: React.MutableRefObject<PatternDrag | null>; reveal: (node: EngineNode) => void;
}) {
  const status = useEditor(s => s.engineStatus);
  const [preview, setPreview] = useState<DropPreview | null>(null), [trim, setTrim] = useState<Trim | null>(null);
  const trimRef = useRef<Trim | null>(null);
  const grabRef = useRef<{ clipId: string; beat: number } | null>(null);
  const rulerStride = Math.max(4, Math.ceil(beats / 4096) * 4);
  const report = (fn: () => void) => { try { fn(); } catch (error) { useEditor.getState().reportError(error); } };
  const dropAt = (event: React.DragEvent, drag: PatternDrag) => clipDropBeat((event.clientX - event.currentTarget.getBoundingClientRect().left) / zoom, drag.grabBeat, snap);
  const endTrim = (cancel = false) => {
    const current = trimRef.current; trimRef.current = null; setTrim(null);
    if (!current || cancel || recording || JSON.stringify(current.original) === JSON.stringify(current.next)) return;
    const node = useEditor.getState().document?.nodes.find(n => n.id === current.nodeId);
    if (node) report(() => void useEditor.getState().sequenceEdit(updateClipOperations(node, current.original.id, current.next), 'Trim arrangement clip'));
  };
  return <div className="timeline-scroll" onDragEnd={() => { dragRef.current = null; setPreview(null); }}>
    <div className="arrangement" style={{ width: 150 + beats * zoom }}>
      <div className="arrangement-ruler"><span>Bars · 4/4</span><div style={{ width: beats * zoom }}>{Array.from({ length: Math.ceil(beats / rulerStride) }, (_, i) => <button key={i} style={{ left: i * rulerStride * zoom, width: zoom * rulerStride }} aria-label={`Seek to bar ${i * rulerStride / 4 + 1}`} onClick={() => void useEditor.getState().seek(i * rulerStride)}>{i * rulerStride / 4 + 1}</button>)}</div></div>
      {lanes.map(node => {
        const data = bankFor(node), live = status?.sequencing?.lanes[node.id]?.mode;
        return <div className={`arrangement-row ${node.type === 'automation' ? 'automation-lane' : ''}`} key={node.id}>
          <div className="arrangement-label"><button onClick={() => reveal(node)} title="Reveal in Patch">{node.name || node.type}</button>{!!live && <button aria-label={`Return ${node.name || node.id} to arrangement`} onClick={() => void useEditor.getState().launchPatterns([{ nodeId: node.id, action: 'return' }], quantization)}>{live === 1 ? 'Live' : 'Stopped'} ↩</button>}</div>
          <div className={`arrangement-track ${live ? 'overridden' : ''}`} data-lane={node.id} style={{ width: beats * zoom, backgroundSize: `${zoom * 4}px 100%, ${zoom}px 100%` }}
            onClick={e => { if (e.target === e.currentTarget) select(null); }}
            onDragLeave={e => { if (!e.currentTarget.contains(e.relatedTarget as Node | null)) setPreview(null); }}
            onDragOver={e => {
              if (recording || !e.dataTransfer.types.includes(PATTERN_MIME)) return;
              e.preventDefault(); const drag = dragRef.current; if (!drag) return;
              const at = dropAt(e, drag);
              try { const clip = clipDropPreview(document, drag, node.id, at, e.ctrlKey); setPreview({ nodeId: node.id, beat: at, length: clip.length }); e.dataTransfer.dropEffect = e.ctrlKey ? 'copy' : 'move'; }
              catch (error) { setPreview({ nodeId: node.id, beat: at, length: 1, error: (error as Error).message }); e.dataTransfer.dropEffect = 'none'; }
            }}
            onDrop={e => {
              e.preventDefault(); setPreview(null);
              if (recording) return;
              report(() => {
                const drag = JSON.parse(e.dataTransfer.getData(PATTERN_MIME)) as PatternDrag;
                const operations = placeClipOperations(document, drag, node.id, dropAt(e, drag), e.ctrlKey);
                const target = operations.find(op => op.op === 'node.data' && op.id === node.id);
                const clips = target?.op === 'node.data' ? target.data.clips as ArrangementClip[] : [];
                const placed = clips.find(c => !data.clips.some(old => JSON.stringify(old) === JSON.stringify(c)));
                void useEditor.getState().sequenceEdit(operations, e.ctrlKey ? 'Copy arrangement clip' : 'Move arrangement clip').then(ok => { if (ok && placed) select({ nodeId: node.id, clipId: placed.id }, { nodeId: node.id, patternId: placed.pattern }); });
              });
              dragRef.current = null;
            }}>
            {data.clips.map(original => {
              const clip = trim?.nodeId === node.id && trim.original.id === original.id ? trim.next : original;
              const pattern = data.patterns.find(p => p.id === clip.pattern);
              const choose = () => select({ nodeId: node.id, clipId: clip.id }, { nodeId: node.id, patternId: clip.pattern });
              return <button key={clip.id} className={`arrangement-clip ${selected?.clipId === clip.id && selected.nodeId === node.id ? 'selected' : ''}`} draggable={!recording && !trim}
                aria-label={`${pattern?.name ?? 'Missing pattern'}, beat ${clip.beat}, length ${clip.length}`} title={`${pattern?.name} · beat ${Number(clip.beat.toFixed(3))} · ${Number(clip.length.toFixed(3))} beats`}
                style={{ left: clip.beat * zoom, width: Math.max(8, clip.length * zoom - 2) }}
                onPointerDown={e => { grabRef.current = { clipId: clip.id, beat: (e.clientX - e.currentTarget.getBoundingClientRect().left) / zoom }; }}
                onDragStart={e => { const drag = { nodeId: node.id, patternId: clip.pattern, clipId: clip.id, grabBeat: grabRef.current?.clipId === clip.id ? grabRef.current.beat : 0 }; dragRef.current = drag; e.dataTransfer.setData(PATTERN_MIME, JSON.stringify(drag)); e.dataTransfer.effectAllowed = 'copyMove'; choose(); }}
                onClick={choose} onDoubleClick={() => useEditor.getState().openPattern(node.id, clip.pattern)}
                onKeyDown={e => {
                  if (e.key === 'Escape') { endTrim(true); select(null); return; }
                  if (e.key === 'Enter') { e.preventDefault(); useEditor.getState().openPattern(node.id, clip.pattern); return; }
                  if (recording) return;
                  let action: (() => void) | undefined;
                  if (['Delete', 'Backspace'].includes(e.key)) action = () => { void useEditor.getState().sequenceEdit([{ op: 'node.data', id: node.id, data: { ...data, clips: data.clips.filter(c => c.id !== clip.id) } }], 'Delete clip'); select(null); };
                  if (e.key === 'ArrowLeft' || e.key === 'ArrowRight') action = () => void useEditor.getState().sequenceEdit(updateClipOperations(node, clip.id, { beat: Math.max(0, clip.beat + (e.key === 'ArrowLeft' ? -1 : 1) * (snap || .25) * (e.shiftKey ? 4 : 1)) }), 'Nudge clip');
                  if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'd') action = () => void useEditor.getState().sequenceEdit(placeClipOperations(document, { nodeId: node.id, patternId: clip.pattern, clipId: clip.id }, node.id, clip.beat + clip.length, true), 'Duplicate clip');
                  if (action) { e.preventDefault(); e.stopPropagation(); report(action); }
                }}>
                <span className="arrangement-clip-name">{pattern?.name}</span><span className="arrangement-loop">{clip.loop !== false ? '↻' : ''}</span>
                {pattern && <ClipPreview pattern={pattern} clip={clip} />}
                {(['start', 'end'] as const).map(edge => <span key={edge} className={`clip-trim clip-trim-${edge}`} title={`Drag to trim ${edge}`} draggable={false}
                  onPointerDown={e => {
                    if (recording || e.button !== 0) return;
                    e.preventDefault(); e.stopPropagation(); choose(); e.currentTarget.setPointerCapture(e.pointerId);
                    const next = { nodeId: node.id, original, next: original, edge, x: e.clientX }; trimRef.current = next; setTrim(next);
                  }}
                  onPointerMove={e => {
                    const current = trimRef.current; if (!current || !pattern) return;
                    const at = current.original.beat + (edge === 'end' ? current.original.length : 0) + (e.clientX - current.x) / zoom;
                    const next = { ...current, next: trimClip(current.original, edge, at, snap, pattern.length, data.clips) }; trimRef.current = next; setTrim(next);
                  }}
                  onPointerUp={e => { if (e.currentTarget.hasPointerCapture(e.pointerId)) e.currentTarget.releasePointerCapture(e.pointerId); endTrim(); }}
                  onPointerCancel={() => endTrim(true)} onLostPointerCapture={() => endTrim(true)} />)}
              </button>;
            })}
            {preview?.nodeId === node.id && <div className={`arrangement-drop-preview ${preview.error ? 'invalid' : ''}`} style={{ left: preview.beat * zoom, width: Math.max(24, preview.length * zoom - 2) }}><span>{preview.error ?? `Beat ${Number(preview.beat.toFixed(3))}`}</span></div>}
            <span className="arrangement-playhead" style={{ left: beat * zoom }} />
          </div>
        </div>;
      })}
    </div>
    <p className="sequence-hint">Drag to move · Ctrl-drag to copy · Drag edges to trim · Double-click to edit · Arrows nudge · Delete removes · Ctrl/Cmd D duplicates</p>
  </div>;
}
