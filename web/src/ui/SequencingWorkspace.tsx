import { useRef, useState } from 'react';
import { useEditor } from '../editor/store';
import { bankFor, dropSlotOperations, isSequencingNode, musicalId, newPattern, PATTERN_MIME, placeClipOperations, updateClipOperations, type ArrangementClip, type PatternDrag } from '../editor/sequencing';
import type { EngineNode, Operation } from '../editor/types';
import { ArrangementTimeline } from './ArrangementTimeline';
import './sequencing.css';

function NumberEdit({ label, value, change, min = 0, step = .25 }: { label: string; value: number; change: (value: number) => void; min?: number; step?: number }) {
  const display = Number(value.toFixed(6));
  return <label>{label}<input key={value} aria-label={label} type="number" min={min} step={step} defaultValue={display} onBlur={e => { const next = e.currentTarget.valueAsNumber; e.currentTarget.value = String(display); if (Number.isFinite(next) && next >= min && next !== display) change(next); }} onKeyDown={e => { if (e.key === 'Escape') e.currentTarget.value = String(display); if (e.key === 'Enter' || e.key === 'Escape') e.currentTarget.blur(); }} /></label>;
}
function dragPattern(event: React.DragEvent, value: PatternDrag) {
  event.dataTransfer.setData(PATTERN_MIME, JSON.stringify(value)); event.dataTransfer.effectAllowed = 'copyMove';
}
function readDrag(event: React.DragEvent): PatternDrag | null {
  try { const data = JSON.parse(event.dataTransfer.getData(PATTERN_MIME)); return typeof data.nodeId === 'string' && typeof data.patternId === 'string' ? data : null; } catch { return null; }
}
export function SequencingWorkspace() {
  const document = useEditor(s => s.document), view = useEditor(s => s.workspace), connected = useEditor(s => s.connected);
  const status = useEditor(s => s.engineStatus);
  const busy = useEditor(s => s.sequenceBusy);
  const midiTarget = useEditor(s => s.midiTarget), recordTarget = useEditor(s => s.recordingTarget);
  const dragRef = useRef<PatternDrag | null>(null);
  const startDrag = (event: React.DragEvent, value: PatternDrag) => { dragRef.current = value; dragPattern(event, value); };
  const [quantization, setQuantization] = useState(4), [snap, setSnap] = useState(1), [preferredZoom, setZoom] = useState(24), [extraRows, setExtraRows] = useState(4);
  const [selection, setSelection] = useState<PatternDrag | null>(null);
  const [clipSelection, setClipSelection] = useState<{ nodeId: string; clipId: string } | null>(null);
  if (!document) return <main className="sequencing-workspace"><p className="sequence-empty">Connect to an engine to sequence patterns.</p></main>;
  const lanes = document.nodes.filter(isSequencingNode).sort((a, b) => a.name.localeCompare(b.name) || a.id.localeCompare(b.id));
  const selectedNode = lanes.find(n => n.id === selection?.nodeId);
  const selectedPattern = selectedNode && bankFor(selectedNode).patterns.find(p => p.id === selection?.patternId);
  const clipNode = lanes.find(n => n.id === clipSelection?.nodeId);
  const selectedClip = clipNode && bankFor(clipNode).clips.find(c => c.id === clipSelection?.clipId);
  const recording = !!status?.sequencing?.take && ['pending', 'recording', 'finishing'].includes(status.sequencing.take.state);
  const rows = Math.min(128, Math.max(extraRows, ...lanes.map(n => bankFor(n).slots.length)));
  const beat = status?.beat ?? 0;
  const beats = Math.max(32, Math.ceil((Math.max(beat, ...lanes.flatMap(n => bankFor(n).clips.map(c => c.beat + c.length))) + 8) / 4) * 4);
  const zoom = Math.min(preferredZoom, 8_000_000 / beats);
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
    report(() => edit(updateClipOperations(clipNode, selectedClip.id, changes), 'Edit arrangement clip'));
  };
  const reveal = (node: EngineNode) => { useEditor.getState().navigateToGroup(node.parent); useEditor.getState().select(node.id); useEditor.getState().setWorkspace('patch'); };
  const launch = (node: EngineNode, patternId: string) => {
    const pattern = bankFor(node).patterns.find(p => p.id === patternId);
    void useEditor.getState().launchPatterns([{ nodeId: node.id, patternId, loop: pattern?.loop ?? true }], quantization);
  };
  return <main className="sequencing-workspace" onDragEnd={() => { dragRef.current = null; }} onKeyDown={e => {
    if (e.target instanceof HTMLInputElement || e.target instanceof HTMLSelectElement || recording) return;
    if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'z') { e.preventDefault(); void (e.shiftKey ? useEditor.getState().redo() : useEditor.getState().undo()); }
  }} aria-label={view === 'live' ? 'Live sequencer' : 'Arrangement sequencer'}>
    <div className="sequence-tools">
      <strong>{view === 'live' ? 'Live' : 'Arrange'}</strong>
      <span className="sequence-position">{Math.floor(beat / 4) + 1}.{Math.floor(beat % 4) + 1} · 4/4</span>
      <label>Launch<select aria-label="Launch quantization" value={quantization} onChange={e => setQuantization(Number(e.target.value))}>{[[0, 'Now'], [1, '1 beat'], [4, '1 bar'], [8, '2 bars']].map(([v, label]) => <option key={v} value={v}>{label}</option>)}</select></label>
      {view === 'arrange' && <><label>Snap<select aria-label="Arrangement snap" value={snap} onChange={e => setSnap(Number(e.target.value))}><option value={0}>Off</option><option value={.25}>¼ beat</option><option value={1}>1 beat</option><option value={4}>1 bar</option></select></label><label>Zoom<input aria-label="Timeline zoom" type="range" min={8} max={48} value={preferredZoom} onChange={e => setZoom(Number(e.target.value))} /></label></>}
      <button disabled={!connected || recording} onClick={() => void useEditor.getState().addStarterInstrument()}>Add instrument</button>
      <button disabled={!connected || recording} onClick={() => void useEditor.getState().createNode('automation', [100, 100], 'root')}>Add automation</button>
      <button disabled={!lanes.length || !connected} onClick={() => void useEditor.getState().launchPatterns(lanes.map(n => ({ nodeId: n.id, action: 'return' })), quantization)}>Return all to arrangement</button>
    </div>
    {!lanes.length ? <div className="sequence-empty"><h2>Patterns become a song</h2><p>Add an instrument, launch patterns in Live, then record the performance into Arrange.</p><p>Choose a master keyboard above, select a lane to audition, and record into an empty slot.</p></div> : <div className="sequence-stage">
      {view === 'live' ? <div className="live-scroll"><table className="live-grid" aria-label="Pattern launcher">
        <thead><tr><th className="scene-heading">Scenes</th>{lanes.map(node => <th key={node.id} className={node.type === 'automation' ? 'automation-lane' : ''}><div className="live-lane-heading"><button aria-label={`Select lane ${node.name || node.id}`} aria-pressed={midiTarget === node.id} onClick={() => useEditor.getState().selectMidiTarget(node.type === 'sequencer' ? node.id : null)} onDoubleClick={() => reveal(node)} title="Select for master keyboard · double-click to reveal in Patch">{node.name || node.type}{midiTarget === node.id ? ' ♫' : ''}</button></div><small>{status?.sequencing?.lanes[node.id]?.queued ? 'Queued…' : status?.sequencing?.lanes[node.id]?.mode === 1 ? 'Live playing' : status?.sequencing?.lanes[node.id]?.mode === 2 ? 'Lane stopped' : 'Following arrangement'} · {node.type === 'automation' ? 'CV' : 'MIDI'}</small></th>)}</tr></thead>
        <tbody>{Array.from({ length: rows }, (_, row) => <tr key={row}><th><button className="scene-launch" disabled={!connected || busy || !lanes.some(n => bankFor(n).slots[row])} aria-label={`Launch scene ${row + 1}`} onClick={() => { const actions = lanes.flatMap(node => { const bank = bankFor(node), id = bank.slots[row], pattern = bank.patterns.find(p => p.id === id); return id && pattern ? [{ nodeId: node.id, patternId: id, loop: pattern.loop ?? true }] : []; }); if (actions.length) void useEditor.getState().launchPatterns(actions, quantization); }}>▶ <span>Scene {row + 1}</span></button></th>{lanes.map(node => {
          const data = bankFor(node), id = data.slots[row], pattern = data.patterns.find(p => p.id === id), playback = status?.sequencing?.lanes[node.id];
          const active = playback?.mode === 1 && playback.patternId === id, queued = playback?.queued?.mode === 1 && playback.queued.patternId === id;
          const recordingHere = recording && recordTarget?.nodeId === node.id && recordTarget.slot === row;
          return <td key={node.id} className={`live-slot ${node.type === 'automation' ? 'automation-lane' : ''} ${active ? 'playing' : ''} ${queued ? 'queued' : ''} ${selection?.nodeId === node.id && selection.slot === row ? 'selected' : ''}`} onDragOver={e => { if (recording || !connected || !e.dataTransfer.types.includes(PATTERN_MIME)) return; e.preventDefault(); e.dataTransfer.dropEffect = e.ctrlKey ? 'copy' : 'move'; }} onDrop={e => { e.preventDefault(); const drag = readDrag(e); if (drag && !recording && connected) report(() => {
              const operations = dropSlotOperations(document, drag, node.id, row, e.ctrlKey);
              void useEditor.getState().sequenceEdit(operations, e.ctrlKey ? 'Copy Live slot' : 'Move Live slot').then(ok => {
                const target = useEditor.getState().document?.nodes.find(n => n.id === node.id);
                const id = target && bankFor(target).slots[row];
                if (ok && id) { setSelection({ nodeId: node.id, patternId: id, slot: row }); setClipSelection(null); }
              });
            }); }}>
            {recordingHere ? <button className="slot-recording" aria-label={`Finish recording in ${node.name || node.id}, scene ${row + 1}`} disabled={busy} onClick={() => void useEditor.getState().finishRecording()}>■ Recording…</button> : pattern ? <div className="live-slot-line" draggable={connected && !recording} onDragStart={e => startDrag(e, { nodeId: node.id, patternId: pattern.id, slot: row })}>
              <button className="clip-launch" disabled={!connected || busy} aria-label={`Launch ${pattern.name} on ${node.name || node.id}`} title={queued ? 'Queued for next launch boundary' : active ? 'Playing · click to retrigger' : 'Launch pattern'} onClick={() => launch(node, pattern.id)}>{queued ? '◷' : '▶'}</button>
              <button className="clip-name" aria-label={`Select ${pattern.name} on ${node.name || node.id}`} onClick={() => { useEditor.getState().selectMidiTarget(node.type === 'sequencer' ? node.id : null); setSelection({ nodeId: node.id, patternId: pattern.id, slot: row }); setClipSelection(null); }} onDoubleClick={() => useEditor.getState().openPattern(node.id, pattern.id)} onKeyDown={e => { if (e.key === 'Enter') useEditor.getState().openPattern(node.id, pattern.id); }}>{pattern.name}</button>
              <span className="clip-length">{Number((pattern.length / 4).toFixed(2))} bar{pattern.length === 4 ? '' : 's'}</span>
              {active && <span className="clip-progress" style={{ width: `${Math.max(0, ((beat - (playback?.start ?? 0)) % pattern.length) / pattern.length) * 100}%` }} />}
            </div> : <div className="empty-slot-actions">{node.type === 'sequencer' && <button className="slot-record" aria-label={`Record MIDI in ${node.name || node.id}, scene ${row + 1}`} title="Record a new pattern here · starts playback" disabled={!connected || recording || busy} onClick={() => void useEditor.getState().recordSlot(node.id, row)}>●</button>}<button className="empty-slot" aria-label={`Create pattern in ${node.name || node.id}, scene ${row + 1}`} disabled={!connected || recording} onDoubleClick={() => void addPattern(node, row)} onClick={() => { useEditor.getState().selectMidiTarget(node.type === 'sequencer' ? node.id : null); setSelection(null); }} onKeyDown={e => { if (e.key === 'Enter') void addPattern(node, row); }}>＋</button></div>}
          </td>;
        })}</tr>)}</tbody>
        <tfoot><tr><th><button onClick={() => setExtraRows(rows + 1)} disabled={rows >= 128}>＋ Scene</button></th>{lanes.map(node => <td key={node.id}><div className="lane-actions"><button aria-label={`Stop lane ${node.name || node.id}`} onClick={() => void useEditor.getState().launchPatterns([{ nodeId: node.id, action: 'stop' }], quantization)}>■</button><button aria-label={`Return ${node.name || node.id} to arrangement`} onClick={() => void useEditor.getState().launchPatterns([{ nodeId: node.id, action: 'return' }], quantization)}>↩</button><button onClick={() => void addPattern(node)} disabled={!connected || recording}>＋ Pattern</button></div></td>)}</tr></tfoot>
      </table><p className="sequence-hint">Select a lane to play the master keyboard · ● records an empty slot · Double-click a name to edit · Global Record captures launches into Arrange</p></div> : <div className="arrange-layout">
        <aside className="arrange-library" aria-label="Pattern library">{lanes.map(node => <section key={node.id}><h3>{node.name || node.type}</h3>{bankFor(node).patterns.map(pattern => <button key={pattern.id} aria-pressed={selection?.nodeId === node.id && selection.patternId === pattern.id} draggable={connected && !recording} onDragStart={e => startDrag(e, { nodeId: node.id, patternId: pattern.id })} onClick={() => { setSelection({ nodeId: node.id, patternId: pattern.id }); setClipSelection(null); }} onDoubleClick={() => useEditor.getState().openPattern(node.id, pattern.id)}>{pattern.name}</button>)}</section>)}</aside>
        <ArrangementTimeline document={document} lanes={lanes} beat={beat} beats={beats} zoom={zoom} snap={snap} recording={recording} quantization={quantization} selected={clipSelection} select={(clip, pattern) => { setClipSelection(clip); if (pattern) setSelection(pattern); }} dragRef={dragRef} reveal={reveal} />
      </div>}
    </div>}
    <fieldset className="sequence-selection" disabled={!connected || recording}>
      {view === 'arrange' && selectedClip && clipNode ? <>
        <strong>{bankFor(clipNode).patterns.find(p => p.id === selectedClip.pattern)?.name}</strong>
        <NumberEdit label="Start beat" value={selectedClip.beat} change={beat => changeClip({ beat })} />
        <NumberEdit label="Clip length" value={selectedClip.length} min={.015625} change={length => changeClip({ length })} />
        <NumberEdit label="Offset" value={selectedClip.offset ?? 0} change={offset => changeClip({ offset })} />
        {clipNode.type === 'sequencer' && <NumberEdit label="Transpose" value={selectedClip.transpose ?? 0} min={-127} step={1} change={transpose => changeClip({ transpose })} />}
        <label className="sequence-check"><input type="checkbox" checked={selectedClip.loop !== false} onChange={e => changeClip({ loop: e.target.checked })} />Loop</label>
        <button disabled={!connected || recording} onClick={() => report(() => edit(placeClipOperations(document, { nodeId: clipNode.id, patternId: selectedClip.pattern, clipId: selectedClip.id }, clipNode.id, selectedClip.beat + selectedClip.length, true), 'Duplicate clip'))}>Duplicate</button>
        <button disabled={!connected || recording} onClick={() => { const data = structuredClone(bankFor(clipNode)), pattern = data.patterns.find(p => p.id === selectedClip.pattern); if (!pattern) return; const unique = { ...pattern, id: musicalId(), name: `${pattern.name} variation` }; data.patterns.push(unique); data.clips = data.clips.map(c => c.id === selectedClip.id ? { ...c, pattern: unique.id } : c); put(clipNode, data, 'Make clip unique'); }}>Make unique</button>
        <button disabled={!connected || recording} onClick={() => { const data = bankFor(clipNode); put(clipNode, { ...data, clips: data.clips.filter(c => c.id !== selectedClip.id) }, 'Delete clip'); setClipSelection(null); }}>Delete clip</button>
      </> : selectedNode && selectedPattern ? <>
        <strong>{selectedPattern.name}</strong><span>{selectedPattern.length} beats · {selectedNode.name || selectedNode.type}</span>
        <button onClick={() => useEditor.getState().openPattern(selectedNode.id, selectedPattern.id)}>Edit</button>
        <button disabled={!connected || recording} onClick={duplicatePattern}>Duplicate pattern</button>
        <button disabled={recording || bankFor(selectedNode).patterns.length <= 1} title="Delete this pattern and its Live slots and arrangement clips. Undo restores all uses." onClick={() => { const data = bankFor(selectedNode); put(selectedNode, { ...data, patterns: data.patterns.filter(p => p.id !== selectedPattern.id), slots: data.slots.map(id => id === selectedPattern.id ? null : id), clips: data.clips.filter(c => c.pattern !== selectedPattern.id) }, 'Delete pattern and its uses'); setSelection(null); }}>Delete pattern</button>
        <button disabled={!connected || recording} onClick={() => report(() => edit(placeClipOperations(document, { nodeId: selectedNode.id, patternId: selectedPattern.id }, selectedNode.id, Math.ceil(beat / 4) * 4, true), 'Add clip at playhead'))}>Place at playhead</button>
        {selection?.slot !== undefined && <button disabled={!connected || recording} onClick={() => { const data = structuredClone(bankFor(selectedNode)); data.slots[selection.slot!] = null; put(selectedNode, data, 'Clear Live slot'); setSelection(null); }}>Clear slot</button>}
        {selectedNode.type === 'automation' && (bankFor(selectedNode).idle ?? [0]).map((value, channel, values) => <NumberEdit key={channel} label={values.length > 1 ? `Idle ch ${channel + 1}` : 'Idle value'} value={value} min={-1e9} change={value => { const data = bankFor(selectedNode); put(selectedNode, { ...data, idle: values.map((old, i) => i === channel ? value : old) }, 'Set automation idle value'); }} />)}
      </> : <span className="muted">Select a pattern or arrangement clip.</span>}
      {recording && <span className="recording-state">● Recording {status?.sequencing?.take?.mode === 'notes' ? 'MIDI input' : 'arrangement'}</span>}
    </fieldset>
  </main>;
}
