import { useState } from 'react';
import { useEditor } from '../editor/store';
import { bankFor, dropSlotOperations, isSequencingNode, musicalId, newPattern, PATTERN_MIME, placeClipOperations, type ArrangementClip, type PatternDrag } from '../editor/sequencing';
import type { EngineNode, Operation } from '../editor/types';
import { PatternEditor } from './PatternEditor';
import './sequencing.css';

function NumberEdit({ label, value, change, min = 0, step = .25 }: { label: string; value: number; change: (value: number) => void; min?: number; step?: number }) {
  const display = Number(value.toFixed(6));
  return <label>{label}<input key={value} aria-label={label} type="number" min={min} step={step} defaultValue={display} onBlur={e => { const next = e.currentTarget.valueAsNumber; if (Number.isFinite(next) && next >= min && next !== display) change(next); }} onKeyDown={e => { if (e.key === 'Enter') e.currentTarget.blur(); }} /></label>;
}
function dragPattern(event: React.DragEvent, value: PatternDrag) {
  event.dataTransfer.setData(PATTERN_MIME, JSON.stringify(value)); event.dataTransfer.effectAllowed = 'copyMove';
}
function readDrag(event: React.DragEvent): PatternDrag | null {
  try { const data = JSON.parse(event.dataTransfer.getData(PATTERN_MIME)); return typeof data.nodeId === 'string' && typeof data.patternId === 'string' ? data : null; } catch { return null; }
}
export function SequencingWorkspace() {
  const document = useEditor(s => s.document), view = useEditor(s => s.workspace), connected = useEditor(s => s.connected);
  const status = useEditor(s => s.engineStatus), patternNode = useEditor(s => s.patternNode), patternId = useEditor(s => s.patternId);
  const busy = useEditor(s => s.sequenceBusy);
  const [quantization, setQuantization] = useState(4), [snap, setSnap] = useState(1), [preferredZoom, setZoom] = useState(24), [extraRows, setExtraRows] = useState(4);
  const [selection, setSelection] = useState<PatternDrag | null>(null);
  const [clipSelection, setClipSelection] = useState<{ nodeId: string; clipId: string } | null>(null);
  if (!document) return <main className="sequencing-workspace"><p className="sequence-empty">Connect to an engine to sequence patterns.</p></main>;
  const lanes = document.nodes.filter(isSequencingNode).sort((a, b) => a.name.localeCompare(b.name) || a.id.localeCompare(b.id));
  const editing = document.nodes.find(n => n.id === patternNode);
  const selectedNode = lanes.find(n => n.id === selection?.nodeId);
  const selectedPattern = selectedNode && bankFor(selectedNode).patterns.find(p => p.id === selection?.patternId);
  const clipNode = lanes.find(n => n.id === clipSelection?.nodeId);
  const selectedClip = clipNode && bankFor(clipNode).clips.find(c => c.id === clipSelection?.clipId);
  const recording = !!status?.sequencing?.take && ['pending', 'recording', 'finishing'].includes(status.sequencing.take.state);
  const rows = Math.min(128, Math.max(extraRows, ...lanes.map(n => bankFor(n).slots.length)));
  const beat = status?.beat ?? 0;
  const beats = Math.max(32, Math.ceil((Math.max(beat, ...lanes.flatMap(n => bankFor(n).clips.map(c => c.beat + c.length))) + 8) / 4) * 4);
  const zoom = Math.min(preferredZoom, 8_000_000 / beats);
  const rulerStride = Math.max(4, Math.ceil(beats / 4096) * 4);
  const edit = (operations: Operation[], label: string) => { void useEditor.getState().sequenceEdit(operations, label); };
  const put = (node: EngineNode, data: Record<string, unknown>, label: string) => edit([{ op: 'node.data', id: node.id, data }], label);
  const report = (fn: () => void) => { try { fn(); } catch (error) { useEditor.getState().reportError(error); } };
  const addPattern = async (node: EngineNode, slot?: number) => {
    const data = structuredClone(bankFor(node)), pattern = newPattern(node.type, data.patterns.length + 1, data.patterns[0].points?.[0]?.values.length ?? 1);
    data.patterns.push(pattern);
    const index = slot ?? (data.slots.indexOf(null) >= 0 ? data.slots.indexOf(null) : data.slots.length);
    while (data.slots.length <= index) data.slots.push(null);
    data.slots[index] = pattern.id;
    if (await useEditor.getState().sequenceEdit([{ op: 'node.data', id: node.id, data }], 'Add pattern')) useEditor.getState().openPattern(node.id, pattern.id);
  };
  const duplicatePattern = () => {
    if (!selectedNode || !selectedPattern) return;
    const data = structuredClone(bankFor(selectedNode)), pattern = { ...structuredClone(selectedPattern), id: musicalId(), name: `${selectedPattern.name} copy` };
    data.patterns.push(pattern); data.slots.push(pattern.id); put(selectedNode, data, 'Duplicate pattern');
  };
  const changeClip = (changes: Partial<ArrangementClip>) => {
    if (!clipNode || !selectedClip) return;
    const data = bankFor(clipNode); put(clipNode, { ...data, clips: data.clips.map(c => c.id === selectedClip.id ? { ...c, ...changes } : c) }, 'Edit arrangement clip');
  };
  const reveal = (node: EngineNode) => { useEditor.getState().navigateToGroup(node.parent); useEditor.getState().select(node.id); useEditor.getState().setWorkspace('patch'); };
  const launch = (node: EngineNode, patternId: string) => {
    const pattern = bankFor(node).patterns.find(p => p.id === patternId);
    void useEditor.getState().launchPatterns([{ nodeId: node.id, patternId, loop: pattern?.loop ?? true }], quantization);
  };
  return <main className="sequencing-workspace" aria-label={view === 'live' ? 'Live sequencer' : 'Arrangement sequencer'}>
    <div className="sequence-tools">
      <strong>{view === 'live' ? 'Live' : 'Arrange'}</strong>
      <span className="sequence-position">{Math.floor(beat / 4) + 1}.{Math.floor(beat % 4) + 1} · 4/4</span>
      <label>Launch<select aria-label="Launch quantization" value={quantization} onChange={e => setQuantization(Number(e.target.value))}>{[[0, 'Now'], [1, '1 beat'], [4, '1 bar'], [8, '2 bars']].map(([v, label]) => <option key={v} value={v}>{label}</option>)}</select></label>
      {view === 'arrange' && <><label>Snap<select aria-label="Arrangement snap" value={snap} onChange={e => setSnap(Number(e.target.value))}><option value={.25}>¼ beat</option><option value={1}>1 beat</option><option value={4}>1 bar</option></select></label><label>Zoom<input aria-label="Timeline zoom" type="range" min={8} max={48} value={preferredZoom} onChange={e => setZoom(Number(e.target.value))} /></label></>}
      <button disabled={!connected || recording} onClick={() => void useEditor.getState().addStarterInstrument()}>Add instrument</button>
      <button disabled={!connected || recording} onClick={() => void useEditor.getState().createNode('automation', [100, 100], 'root')}>Add automation</button>
      <button disabled={!lanes.length || !connected} onClick={() => void useEditor.getState().launchPatterns(lanes.map(n => ({ nodeId: n.id, action: 'return' })), quantization)}>Return all to arrangement</button>
    </div>
    {!lanes.length ? <div className="sequence-empty"><h2>Patterns become a song</h2><p>Add an instrument, launch patterns in Live, then record the performance into Arrange.</p><p>Connect a keyboard to the sequencer’s MIDI input to record new notes.</p></div> : <div className="sequence-stage">
      {view === 'live' ? <div className="live-scroll"><table className="live-grid" aria-label="Pattern launcher">
        <thead><tr><th className="scene-heading">Scenes</th>{lanes.map(node => <th key={node.id} className={node.type === 'automation' ? 'automation-lane' : ''}><div className="live-lane-heading"><button onClick={() => reveal(node)} title="Reveal in patch">{node.name || node.type}</button>{node.type === 'sequencer' && <button className="midi-record" aria-label={`Record MIDI into ${node.name || node.id}`} title="Record MIDI input into a new pattern" disabled={recording || busy} onClick={() => void useEditor.getState().recordPerformance(node.id)}>●</button>}</div><small>{node.type === 'automation' ? 'Signal automation' : 'MIDI input → output'}</small></th>)}</tr></thead>
        <tbody>{Array.from({ length: rows }, (_, row) => <tr key={row}><th><button className="scene-launch" aria-label={`Launch scene ${row + 1}`} onClick={() => { const actions = lanes.flatMap(node => { const bank = bankFor(node), id = bank.slots[row], pattern = bank.patterns.find(p => p.id === id); return id && pattern ? [{ nodeId: node.id, patternId: id, loop: pattern.loop ?? true }] : []; }); if (actions.length) void useEditor.getState().launchPatterns(actions, quantization); }}>▶ <span>Scene {row + 1}</span></button></th>{lanes.map(node => {
          const data = bankFor(node), id = data.slots[row], pattern = data.patterns.find(p => p.id === id), playback = status?.sequencing?.lanes[node.id];
          const active = playback?.mode === 1 && playback.patternId === id, queued = playback?.queued?.mode === 1 && playback.queued.patternId === id;
          return <td key={node.id} className={`live-slot ${node.type === 'automation' ? 'automation-lane' : ''} ${active ? 'playing' : ''} ${queued ? 'queued' : ''} ${selection?.nodeId === node.id && selection.slot === row ? 'selected' : ''}`} onDragOver={e => { e.preventDefault(); e.dataTransfer.dropEffect = e.ctrlKey ? 'copy' : 'move'; }} onDrop={e => { e.preventDefault(); const drag = readDrag(e); if (drag && !recording) report(() => edit(dropSlotOperations(document, drag, node.id, row, e.ctrlKey), 'Move Live slot')); }}>
            {pattern ? <div className="live-slot-line" draggable={!recording} onDragStart={e => dragPattern(e, { nodeId: node.id, patternId: pattern.id, slot: row })}>
              <button className="clip-launch" aria-label={`Launch ${pattern.name} on ${node.name || node.id}`} title={queued ? 'Queued for next launch boundary' : active ? 'Playing · click to retrigger' : 'Launch pattern'} onClick={() => launch(node, pattern.id)}>{queued ? '◷' : '▶'}</button>
              <button className="clip-name" aria-label={`Select ${pattern.name} on ${node.name || node.id}`} onClick={() => { setSelection({ nodeId: node.id, patternId: pattern.id, slot: row }); setClipSelection(null); }} onDoubleClick={() => useEditor.getState().openPattern(node.id, pattern.id)} onKeyDown={e => { if (e.key === 'Enter') useEditor.getState().openPattern(node.id, pattern.id); }}>{pattern.name}</button>
              <span className="clip-length">{pattern.length / 4}b</span>
              {active && <span className="clip-progress" style={{ width: `${Math.max(0, ((beat - (playback?.start ?? 0)) % pattern.length) / pattern.length) * 100}%` }} />}
            </div> : <button className="empty-slot" aria-label={`Create pattern in ${node.name || node.id}, scene ${row + 1}`} disabled={recording} onDoubleClick={() => void addPattern(node, row)} onClick={() => setSelection(null)} onKeyDown={e => { if (e.key === 'Enter') void addPattern(node, row); }}>＋</button>}
          </td>;
        })}</tr>)}</tbody>
        <tfoot><tr><th><button onClick={() => setExtraRows(rows + 1)} disabled={rows >= 128}>＋ Scene</button></th>{lanes.map(node => <td key={node.id}><div className="lane-actions"><button aria-label={`Stop lane ${node.name || node.id}`} onClick={() => void useEditor.getState().launchPatterns([{ nodeId: node.id, action: 'stop' }], quantization)}>■</button><button aria-label={`Return ${node.name || node.id} to arrangement`} onClick={() => void useEditor.getState().launchPatterns([{ nodeId: node.id, action: 'return' }], quantization)}>↩</button><button onClick={() => void addPattern(node)} disabled={recording}>＋ Pattern</button></div></td>)}</tr></tfoot>
      </table><p className="sequence-hint">Double-click a name to edit · Drag to move · Ctrl-drag to copy · Empty slots leave playback unchanged</p></div> : <div className="arrange-layout">
        <aside className="arrange-library" aria-label="Pattern library">{lanes.map(node => <section key={node.id}><h3>{node.name || node.type}</h3>{bankFor(node).patterns.map(pattern => <button key={pattern.id} draggable={!recording} onDragStart={e => dragPattern(e, { nodeId: node.id, patternId: pattern.id })} onClick={() => { setSelection({ nodeId: node.id, patternId: pattern.id }); setClipSelection(null); }} onDoubleClick={() => useEditor.getState().openPattern(node.id, pattern.id)}>{pattern.name}</button>)}</section>)}</aside>
        <div className="timeline-scroll"><div className="arrangement" style={{ width: 150 + beats * zoom }}>
          <div className="arrangement-ruler"><span>Bars</span><div style={{ width: beats * zoom }}>{Array.from({ length: Math.ceil(beats / rulerStride) }, (_, i) => <button key={i} style={{ left: i * rulerStride * zoom, width: zoom * rulerStride }} aria-label={`Seek to bar ${i * rulerStride / 4 + 1}`} onClick={() => void useEditor.getState().seek(i * rulerStride)}>{i * rulerStride / 4 + 1}</button>)}</div></div>
          {lanes.map(node => { const data = bankFor(node), live = status?.sequencing?.lanes[node.id]?.mode; return <div className={`arrangement-row ${node.type === 'automation' ? 'automation-lane' : ''}`} key={node.id}>
            <div className="arrangement-label"><button onClick={() => reveal(node)}>{node.name || node.type}</button>{!!live && <button aria-label={`Return ${node.name || node.id} to arrangement`} onClick={() => void useEditor.getState().launchPatterns([{ nodeId: node.id, action: 'return' }], quantization)}>Live ↩</button>}</div>
            <div className={`arrangement-track ${live ? 'overridden' : ''}`} style={{ width: beats * zoom, backgroundSize: `${zoom * 4}px 100%` }} onDragOver={e => { e.preventDefault(); e.dataTransfer.dropEffect = e.ctrlKey ? 'copy' : 'move'; }} onDrop={e => { e.preventDefault(); const drag = readDrag(e), at = Math.round((e.clientX - e.currentTarget.getBoundingClientRect().left) / zoom / snap) * snap; if (drag && !recording) report(() => edit(placeClipOperations(document, drag, node.id, at, e.ctrlKey), 'Place arrangement clip')); }}>
              {data.clips.map(clip => { const pattern = data.patterns.find(p => p.id === clip.pattern); return <button key={clip.id} className={`arrangement-clip ${clipSelection?.clipId === clip.id && clipSelection.nodeId === node.id ? 'selected' : ''}`} draggable={!recording} aria-label={`${pattern?.name ?? 'Missing pattern'}, beat ${clip.beat}, length ${clip.length}`} style={{ left: clip.beat * zoom, width: Math.max(8, clip.length * zoom - 2) }} onDragStart={e => dragPattern(e, { nodeId: node.id, patternId: clip.pattern, clipId: clip.id })} onClick={() => { setClipSelection({ nodeId: node.id, clipId: clip.id }); setSelection({ nodeId: node.id, patternId: clip.pattern }); }} onDoubleClick={() => useEditor.getState().openPattern(node.id, clip.pattern)}>{pattern?.name}<span>{clip.loop !== false ? '↻' : ''}</span></button>; })}
              <span className="arrangement-playhead" style={{ left: beat * zoom }} />
            </div>
          </div>; })}
        </div><p className="sequence-hint">Drag patterns onto lanes · Double-click clips to edit · Select a clip to trim, transpose, or make unique</p></div>
      </div>}
    </div>}
    <fieldset className="sequence-selection" disabled={recording}>
      {view === 'arrange' && selectedClip && clipNode ? <>
        <strong>{bankFor(clipNode).patterns.find(p => p.id === selectedClip.pattern)?.name}</strong>
        <NumberEdit label="Start beat" value={selectedClip.beat} change={beat => changeClip({ beat })} />
        <NumberEdit label="Clip length" value={selectedClip.length} min={.015625} change={length => changeClip({ length })} />
        <NumberEdit label="Offset" value={selectedClip.offset ?? 0} change={offset => changeClip({ offset })} />
        {clipNode.type === 'sequencer' && <NumberEdit label="Transpose" value={selectedClip.transpose ?? 0} min={-127} step={1} change={transpose => changeClip({ transpose })} />}
        <label className="sequence-check"><input type="checkbox" checked={selectedClip.loop !== false} onChange={e => changeClip({ loop: e.target.checked })} />Loop</label>
        <button disabled={recording} onClick={() => report(() => edit(placeClipOperations(document, { nodeId: clipNode.id, patternId: selectedClip.pattern, clipId: selectedClip.id }, clipNode.id, selectedClip.beat + selectedClip.length, true), 'Duplicate clip'))}>Duplicate</button>
        <button disabled={recording} onClick={() => { const data = structuredClone(bankFor(clipNode)), pattern = data.patterns.find(p => p.id === selectedClip.pattern); if (!pattern) return; const unique = { ...pattern, id: musicalId(), name: `${pattern.name} variation` }; data.patterns.push(unique); data.clips = data.clips.map(c => c.id === selectedClip.id ? { ...c, pattern: unique.id } : c); put(clipNode, data, 'Make clip unique'); }}>Make unique</button>
        <button disabled={recording} onClick={() => { const data = bankFor(clipNode); put(clipNode, { ...data, clips: data.clips.filter(c => c.id !== selectedClip.id) }, 'Delete clip'); setClipSelection(null); }}>Delete clip</button>
      </> : selectedNode && selectedPattern ? <>
        <strong>{selectedPattern.name}</strong><span>{selectedPattern.length} beats · {selectedNode.name || selectedNode.type}</span>
        <button onClick={() => useEditor.getState().openPattern(selectedNode.id, selectedPattern.id)}>Edit</button>
        <button disabled={recording} onClick={duplicatePattern}>Duplicate pattern</button>
        <button disabled={recording || bankFor(selectedNode).patterns.length <= 1} title="Delete this pattern and its Live slots and arrangement clips. Undo restores all uses." onClick={() => { const data = bankFor(selectedNode); put(selectedNode, { ...data, patterns: data.patterns.filter(p => p.id !== selectedPattern.id), slots: data.slots.map(id => id === selectedPattern.id ? null : id), clips: data.clips.filter(c => c.pattern !== selectedPattern.id) }, 'Delete pattern and its uses'); setSelection(null); }}>Delete pattern</button>
        <button disabled={recording} onClick={() => report(() => edit(placeClipOperations(document, { nodeId: selectedNode.id, patternId: selectedPattern.id }, selectedNode.id, Math.ceil(beat / 4) * 4, true), 'Add clip at playhead'))}>Place at playhead</button>
        {selection?.slot !== undefined && <button disabled={recording} onClick={() => { const data = structuredClone(bankFor(selectedNode)); data.slots[selection.slot!] = null; put(selectedNode, data, 'Clear Live slot'); setSelection(null); }}>Clear slot</button>}
        {selectedNode.type === 'automation' && (bankFor(selectedNode).idle ?? [0]).map((value, channel, values) => <NumberEdit key={channel} label={values.length > 1 ? `Idle ch ${channel + 1}` : 'Idle value'} value={value} min={-1e9} change={value => { const data = bankFor(selectedNode); put(selectedNode, { ...data, idle: values.map((old, i) => i === channel ? value : old) }, 'Set automation idle value'); }} />)}
      </> : <span className="muted">Select a pattern or arrangement clip.</span>}
      {recording && <span className="recording-state">● Recording {status?.sequencing?.take?.mode === 'notes' ? 'MIDI input' : 'arrangement'}</span>}
    </fieldset>
    {editing && <PatternEditor key={`${editing.id}:${editing.incarnation}:${patternId}`} initialNode={editing} patternId={patternId} docked />}
  </main>;
}
