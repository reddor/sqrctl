import { useEffect, useRef, useState } from 'react';
import { useEditor } from '../editor/store';
import { bankFor, deleteClipSelection, deletePatternOperations, dropSlotOperations, isSequencingNode, liveSceneRows, musicalId, newPattern, PATTERN_MIME, placeClipOperations, placeClipSelection, sceneActions, updateClipOperations, type ArrangementClip, type ClipSelection, type PatternDrag } from '../editor/sequencing';
import { timelineZoom } from '../editor/timeline';
import type { EngineNode, Operation } from '../editor/types';
import { ArrangementTimeline, type ClipAction } from './ArrangementTimeline';
import './sequencing.css';

const LIVE_CHANNEL_WIDTH = 120;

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
  const [quantization, setQuantization] = useState(4), [snap, setSnap] = useState(1), [preferredZoom, setZoom] = useState(24), [extraRows, setExtraRows] = useState(8);
  const stage = useRef<HTMLDivElement>(null);
  const [visibleRows, setVisibleRows] = useState(8);
  const [stageWidth, setStageWidth] = useState(0);
  const [timelineWidth, setTimelineWidth] = useState(0);
  const [dropTarget, setDropTarget] = useState<{ nodeId: string; row: number } | null>(null);
  useEffect(() => {
    const element = stage.current;
    if (!element) return;
    const resize = new ResizeObserver(([entry]) => {
      setVisibleRows(Math.max(8, Math.ceil((entry.contentRect.height - 120) / 44)));
      setStageWidth(entry.contentRect.width);
    });
    resize.observe(element);
    return () => resize.disconnect();
  }, [!!document, view, !!document?.nodes.some(isSequencingNode)]);
  const [selection, setSelection] = useState<PatternDrag | null>(null);
  const [clipSelections, setClipSelections] = useState<ClipSelection[]>([]);
  const setClipSelection = (selection: ClipSelection | null) => setClipSelections(selection ? [selection] : []);
  if (!document) return <main className="sequencing-workspace"><p className="sequence-empty">Connect to an engine to sequence patterns.</p></main>;
  const lanes = document.nodes.filter(isSequencingNode).sort((a, b) => a.name.localeCompare(b.name) || a.id.localeCompare(b.id));
  const selectedNode = lanes.find(n => n.id === selection?.nodeId);
  const selectedPattern = selectedNode && bankFor(selectedNode).patterns.find(p => p.id === selection?.patternId);
  const selectedClips = clipSelections.filter(s => lanes.some(n => n.id === s.nodeId && bankFor(n).clips.some(c => c.id === s.clipId)));
  const clipSelection = selectedClips.length === 1 ? selectedClips[0] : null;
  const clipNode = lanes.find(n => n.id === clipSelection?.nodeId);
  const selectedClip = clipNode && bankFor(clipNode).clips.find(c => c.id === clipSelection?.clipId);
  const recording = !!status?.sequencing?.take && ['pending', 'recording', 'finishing'].includes(status.sequencing.take.state);
  const rows = liveSceneRows(lanes, Math.max(extraRows, visibleRows));
  const spareColumns = Array.from({ length: Math.max(1, Math.ceil((stageWidth - 144) / LIVE_CHANNEL_WIDTH) - lanes.length) }, (_, i) => i);
  const beat = status?.beat ?? 0;
  const beats = Math.max(32, Math.ceil((Math.max(beat, ...lanes.flatMap(n => bankFor(n).clips.map(c => c.beat + c.length))) + 8) / 4) * 4);
  const zoom = timelineZoom(preferredZoom, beats, timelineWidth);
  const fitZoom = Math.max(1, timelineWidth - 150) / beats;
  const minZoom = fitZoom / 16, maxZoom = timelineZoom(Infinity, beats, timelineWidth);
  const edit = (operations: Operation[], label: string) => { void useEditor.getState().sequenceEdit(operations, label); };
  const put = (node: EngineNode, data: Record<string, unknown>, label: string) => edit([{ op: 'node.data', id: node.id, data }], label);
  const report = (fn: () => void) => { try { fn(); } catch (error) { useEditor.getState().reportError(error); } };
  const editClipSelection = (action: ClipAction, targets: ClipSelection[], delta = 0) => {
    if (!connected || recording || busy || !targets.length) return;
    report(() => {
      const anchor = targets[0], clips = targets.map(s => bankFor(lanes.find(n => n.id === s.nodeId)!).clips.find(c => c.id === s.clipId)!);
      const distance = action === 'duplicate' ? Math.max(...clips.map(c => c.beat + c.length)) - Math.min(...clips.map(c => c.beat)) : delta;
      const result = action === 'delete' ? { operations: deleteClipSelection(document, targets), selection: [] } : placeClipSelection(document, targets, anchor, anchor.nodeId, clips[0].beat + distance, action === 'duplicate');
      void useEditor.getState().sequenceEdit(result.operations, `${action === 'delete' ? 'Delete' : action === 'duplicate' ? 'Duplicate' : 'Nudge'} arrangement clips`).then(ok => { if (ok) setClipSelections(result.selection); });
    });
  };
  const addPattern = async (node: EngineNode, slot?: number) => {
    const data = structuredClone(bankFor(node)), pattern = newPattern(node.type, data.patterns.length + 1, data.patterns[0]?.points?.[0]?.values.length ?? data.idle?.length ?? 1);
    if (data.patterns.length >= 64) { useEditor.getState().reportError('This lane already has 64 patterns. Delete a pattern first.'); return; }
    data.patterns.push(pattern);
    const index = slot ?? (data.slots.indexOf(null) >= 0 ? data.slots.indexOf(null) : data.slots.length);
    if (index >= 128) { useEditor.getState().reportError('Live supports up to 128 scenes. Clear a slot first.'); return; }
    while (data.slots.length <= index) data.slots.push(null);
    data.slots[index] = pattern.id;
    if (await useEditor.getState().sequenceEdit([{ op: 'node.data', id: node.id, data }], 'Add pattern')) useEditor.getState().openPattern(node.id, pattern.id);
  };
  const duplicatePattern = () => {
    if (!selectedNode || !selectedPattern) return;
    const data = structuredClone(bankFor(selectedNode)), pattern = { ...structuredClone(selectedPattern), id: musicalId(), name: `${selectedPattern.name} copy` };
    const slot = data.slots.indexOf(null) >= 0 ? data.slots.indexOf(null) : data.slots.length;
    if (data.patterns.length >= 64 || slot >= 128) { useEditor.getState().reportError('Make room for another pattern and Live slot first.'); return; }
    data.patterns.push(pattern); data.slots[slot] = pattern.id; put(selectedNode, data, 'Duplicate pattern');
  };
  const deletePattern = async (node: EngineNode, id: string) => {
    if (!connected || recording || busy) return;
    const ok = await useEditor.getState().sequenceEdit(deletePatternOperations(node, id), 'Delete pattern and its uses');
    if (ok) { setSelection(current => current?.nodeId === node.id && current.patternId === id ? null : current); setClipSelection(null); }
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
  return <main className={`sequencing-workspace ${view === 'live' ? 'live-workspace' : ''}`} onDragEnd={() => { dragRef.current = null; setDropTarget(null); }} onKeyDown={e => {
    if ((e.target as Element).closest('input, textarea, select, [contenteditable="true"]') || recording) return;
    if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'z') { e.preventDefault(); void (e.shiftKey ? useEditor.getState().redo() : useEditor.getState().undo()); }
    if (view === 'live' && ['Delete', 'Backspace'].includes(e.key) && selectedNode && selectedPattern) { e.preventDefault(); void deletePattern(selectedNode, selectedPattern.id); }
  }} aria-label={view === 'live' ? 'Live sequencer' : 'Arrangement sequencer'}>
    <div className="sequence-tools">
      <strong className="sequence-title">{view === 'live' ? 'Live' : 'Arrange'}</strong>
      <span className="sequence-position">{Math.floor(beat / 4) + 1}.{Math.floor(beat % 4) + 1} · 4/4</span>
      <label>Launch<select aria-label="Launch quantization" value={quantization} onChange={e => setQuantization(Number(e.target.value))}>{[[0, 'Now'], [1, '1 beat'], [4, '1 bar'], [8, '2 bars']].map(([v, label]) => <option key={v} value={v}>{label}</option>)}</select></label>
      {view === 'arrange' && <><label>Snap<select aria-label="Arrangement snap" value={snap} onChange={e => setSnap(Number(e.target.value))}><option value={0}>Off</option><option value={.25}>¼ beat</option><option value={1}>1 beat</option><option value={4}>1 bar</option></select></label><label>Zoom<input aria-label="Timeline zoom" aria-valuetext={`${Number(zoom.toPrecision(3))} pixels per beat`} type="range" min={Math.log2(minZoom)} max={Math.log2(maxZoom)} step="any" value={Math.log2(zoom)} onChange={e => setZoom(2 ** Number(e.target.value))} /></label><button onClick={() => setZoom(fitZoom)}>Fit track</button></>}
      <button disabled={!connected || recording} onClick={() => void useEditor.getState().addStarterInstrument()}>Add instrument</button>
      <button disabled={!connected || recording} onClick={() => void useEditor.getState().createNode('automation', [100, 100], 'root')}>Add automation</button>
      <div className="sequence-global-actions">
        <button className="stop-all" aria-label="Stop all channels" disabled={!lanes.length || !connected || busy} title="Stop every sequencer and automation lane at the launch boundary, keeping the transport running" onClick={() => void useEditor.getState().launchPatterns(lanes.map(n => ({ nodeId: n.id, action: 'stop' })), quantization)}>■ Stop all channels</button>
        <button aria-label="Return all to arrangement" disabled={!lanes.length || !connected || busy} onClick={() => void useEditor.getState().launchPatterns(lanes.map(n => ({ nodeId: n.id, action: 'return' })), quantization)}>↩ Return all to arrangement</button>
      </div>
    </div>
    {!lanes.length ? <div className="sequence-empty"><h2>Patterns become a song</h2><p>Add an instrument, launch patterns in Live, then record the performance into Arrange.</p><p>Choose a master keyboard above, select a lane to audition, and record into an empty slot.</p></div> : <div className="sequence-stage" ref={stage}>
      {view === 'live' ? <div className="live-scroll" onDragLeave={e => { if (!e.currentTarget.contains(e.relatedTarget as globalThis.Node | null)) setDropTarget(null); }}><table className="live-grid" style={{ width: 144 + (lanes.length + spareColumns.length) * LIVE_CHANNEL_WIDTH }} aria-label="Pattern launcher">
        <colgroup><col style={{ width: 144 }} /><col span={lanes.length + spareColumns.length} style={{ width: LIVE_CHANNEL_WIDTH }} /></colgroup>
        <thead><tr><th className="scene-heading">Scenes</th>{lanes.map(node => <th key={node.id} className={node.type === 'automation' ? 'automation-lane' : ''}>
          <div className="live-lane-heading"><button aria-label={`Select lane ${node.name || node.id}`} aria-pressed={midiTarget === node.id} onClick={() => useEditor.getState().selectMidiTarget(node.id)} onDoubleClick={() => reveal(node)} title={node.type === 'sequencer' ? 'Select for master keyboard · double-click to reveal in Patch' : 'Double-click to reveal in Patch'}>{node.name || node.type}{midiTarget === node.id ? ' ♫' : ''}</button></div>
          <small>{status?.sequencing?.lanes[node.id]?.queued ? 'Queued…' : status?.sequencing?.lanes[node.id]?.mode === 1 ? 'Live playing' : status?.sequencing?.lanes[node.id]?.mode === 2 ? 'Lane stopped' : 'Following arrangement'} · {node.type === 'automation' ? 'CV' : 'MIDI'}</small>
        </th>)}{spareColumns.map(i => <th key={`spare-${i}`} className="live-spare" aria-label={i === 0 ? 'Add a channel' : 'Space for another channel'}>{i === 0 && <button className="add-live-channel" disabled={!connected || recording || busy} title="Add an instrument with a sequencer channel" onClick={() => void useEditor.getState().addStarterInstrument()}>＋ Add channel</button>}</th>)}</tr></thead>
        <tbody>{Array.from({ length: rows }, (_, row) => <tr key={row}><th><button className="scene-launch" disabled={!connected || busy} aria-label={`Launch scene ${row + 1}`} onClick={() => void useEditor.getState().launchPatterns(sceneActions(lanes, row), quantization)}>▶ <span>Scene {row + 1}</span></button></th>{lanes.map(node => {
          const data = bankFor(node), id = data.slots[row], pattern = data.patterns.find(p => p.id === id), playback = status?.sequencing?.lanes[node.id];
          const active = playback?.mode === 1 && playback.patternId === id, queued = playback?.queued?.mode === 1 && playback.queued.patternId === id;
          const recordingHere = recording && recordTarget?.nodeId === node.id && recordTarget.slot === row;
          return <td key={node.id} className={`live-slot ${node.type === 'automation' ? 'automation-lane' : ''} ${pattern ? 'occupied' : 'vacant'} ${active ? 'playing' : ''} ${queued ? 'queued' : ''} ${dropTarget?.nodeId === node.id && dropTarget.row === row ? 'drop-target' : ''} ${selection?.nodeId === node.id && selection.slot === row ? 'selected' : ''}`} onDragOver={e => { if (recording || busy || !connected || !e.dataTransfer.types.includes(PATTERN_MIME)) return; e.preventDefault(); setDropTarget({ nodeId: node.id, row }); e.dataTransfer.dropEffect = e.ctrlKey || e.metaKey ? 'copy' : 'move'; }} onDrop={e => { e.preventDefault(); setDropTarget(null); const drag = readDrag(e); if (drag && !recording && !busy && connected) report(() => {
              const copy = e.ctrlKey || e.metaKey;
              const operations = dropSlotOperations(document, drag, node.id, row, copy);
              void useEditor.getState().sequenceEdit(operations, copy ? 'Copy Live slot' : 'Move Live slot').then(ok => {
                const target = useEditor.getState().document?.nodes.find(n => n.id === node.id);
                const id = target && bankFor(target).slots[row];
                if (ok && id) { setSelection({ nodeId: node.id, patternId: id, slot: row }); setClipSelection(null); }
              });
            }); }}>
            {recordingHere ? <button className="slot-recording" aria-label={`${status?.sequencing?.take?.state === 'pending' ? 'Cancel queued recording' : 'Finish recording'} in ${node.name || node.id}, scene ${row + 1}`} disabled={busy} onClick={() => void useEditor.getState().finishRecording()}>{status?.sequencing?.take?.state === 'pending' ? '◷ Next bar…' : '■ Recording…'}</button> : pattern ? <div className="live-slot-line" draggable={connected && !recording} onDragStart={e => startDrag(e, { nodeId: node.id, patternId: pattern.id, slot: row })}>
              <button className="clip-launch" disabled={!connected || busy} aria-label={`Launch ${pattern.name} on ${node.name || node.id}`} title={queued ? 'Queued for next launch boundary' : active ? 'Playing · click to retrigger' : 'Launch pattern'} onClick={() => launch(node, pattern.id)}>{queued ? '◷' : '▶'}</button>
              <button className="clip-name" title={pattern.name} aria-label={`Select ${pattern.name} on ${node.name || node.id}`} onClick={() => { useEditor.getState().selectMidiTarget(node.id); setSelection({ nodeId: node.id, patternId: pattern.id, slot: row }); setClipSelection(null); }} onDoubleClick={() => useEditor.getState().openPattern(node.id, pattern.id)} onKeyDown={e => { if (e.key === 'Enter') useEditor.getState().openPattern(node.id, pattern.id); }}>{pattern.name}</button>
              <span className="clip-length">{Number((pattern.length / 4).toFixed(2))} bar{pattern.length === 4 ? '' : 's'}</span>
              <button className="slot-delete" aria-label={`Delete ${pattern.name} on ${node.name || node.id}`} title="Delete pattern and all its slots and arrangement clips · Undo restores everything" disabled={!connected || recording || busy} onClick={() => void deletePattern(node, pattern.id)}>×</button>
              {active && <span className="clip-progress" style={{ width: `${Math.max(0, ((beat - (playback?.start ?? 0)) % pattern.length) / pattern.length) * 100}%` }} />}
            </div> : <div className="empty-slot-actions">{node.type === 'sequencer' && <button className="slot-record" aria-label={`Record MIDI in ${node.name || node.id}, scene ${row + 1}`} title="Record a new pattern at the next bar · starts playback" disabled={!connected || recording || busy} onClick={() => void useEditor.getState().recordSlot(node.id, row)}>●</button>}<button className="empty-slot" aria-label={`Create pattern in ${node.name || node.id}, scene ${row + 1}`} disabled={!connected || recording} onDoubleClick={() => void addPattern(node, row)} onClick={() => { useEditor.getState().selectMidiTarget(node.id); setSelection(null); }} onKeyDown={e => { if (e.key === 'Enter') void addPattern(node, row); }}>＋</button></div>}
          </td>;
        })}{spareColumns.map(i => <td key={`spare-${i}`} className="live-spare live-spare-slot" />)}</tr>)}</tbody>
        <tfoot><tr><th><button onClick={() => setExtraRows(rows + 4)} disabled={rows >= 128}>＋ More scenes</button></th>{lanes.map(node => <td key={node.id}><div className="lane-actions">
          <button aria-label={`Stop lane ${node.name || node.id}`} disabled={!connected || busy} title="Stop this channel, overriding the arrangement" onClick={() => void useEditor.getState().launchPatterns([{ nodeId: node.id, action: 'stop' }], quantization)}>■</button>
          <button aria-label={`Return ${node.name || node.id} to arrangement`} disabled={!connected || busy} title="Follow the arrangement" onClick={() => void useEditor.getState().launchPatterns([{ nodeId: node.id, action: 'return' }], quantization)}>↩</button>
          <button aria-label={`Add pattern to ${node.name || node.id}`} title="Add pattern" onClick={() => void addPattern(node)} disabled={!connected || recording || busy}>＋</button>
        </div></td>)}{spareColumns.map(i => <td key={`spare-${i}`} className="live-spare" />)}</tr></tfoot>
      </table></div> : <div className="arrange-layout">
        <aside className="arrange-library" aria-label="Pattern library">{lanes.map(node => <section key={node.id}><h3>{node.name || node.type}</h3>{bankFor(node).patterns.map(pattern => <button key={pattern.id} aria-pressed={selection?.nodeId === node.id && selection.patternId === pattern.id} draggable={connected && !recording} onDragStart={e => startDrag(e, { nodeId: node.id, patternId: pattern.id })} onClick={() => { setSelection({ nodeId: node.id, patternId: pattern.id }); setClipSelection(null); }} onDoubleClick={() => useEditor.getState().openPattern(node.id, pattern.id)}>{pattern.name}</button>)}</section>)}</aside>
        <ArrangementTimeline document={document} lanes={lanes} beat={beat} beats={beats} zoom={zoom} setZoom={setZoom} setWidth={setTimelineWidth} snap={snap} recording={recording} quantization={quantization} selected={selectedClips} select={(clips, pattern) => { setClipSelections(clips); if (pattern) setSelection(pattern); }} editSelection={editClipSelection} dragRef={dragRef} reveal={reveal} />
      </div>}
    </div>}
    {view === 'live' && <p className="sequence-hint">Drag into an empty row to build a scene · Ctrl/⌘-drag to copy · Double-click to edit or create · × deletes a pattern · ● records MIDI</p>}
    <fieldset className="sequence-selection" disabled={!connected || recording || busy}>
      {view === 'arrange' && selectedClips.length > 1 ? <>
        <strong role="status">{selectedClips.length} clips selected</strong>
        <button onClick={() => editClipSelection('duplicate', selectedClips)}>Duplicate selection</button>
        <button onClick={() => editClipSelection('delete', selectedClips)}>Delete selection</button>
        <button onClick={() => setClipSelections([])}>Clear selection</button>
        <span className="muted">Drag or use arrow keys to move the selection together.</span>
      </> : view === 'arrange' && selectedClip && clipNode ? <>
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
        <button className="delete-pattern" title="Delete this pattern and its Live slots and arrangement clips. Undo restores all uses." onClick={() => void deletePattern(selectedNode, selectedPattern.id)}>Delete pattern</button>
        <button disabled={!connected || recording} onClick={() => report(() => edit(placeClipOperations(document, { nodeId: selectedNode.id, patternId: selectedPattern.id }, selectedNode.id, Math.ceil(beat / 4) * 4, true), 'Add clip at playhead'))}>Place at playhead</button>
        {selection?.slot !== undefined && <button disabled={!connected || recording} onClick={() => { const data = structuredClone(bankFor(selectedNode)); data.slots[selection.slot!] = null; put(selectedNode, data, 'Clear Live slot'); setSelection(null); }}>Clear slot</button>}
        {selectedNode.type === 'automation' && (bankFor(selectedNode).idle ?? [0]).map((value, channel, values) => <NumberEdit key={channel} label={values.length > 1 ? `Idle ch ${channel + 1}` : 'Idle value'} value={value} min={-1e9} change={value => { const data = bankFor(selectedNode); put(selectedNode, { ...data, idle: values.map((old, i) => i === channel ? value : old) }, 'Set automation idle value'); }} />)}
      </> : <span className="muted">Select a pattern or arrangement clip.</span>}
      {recording && <span className="recording-state">● Recording {status?.sequencing?.take?.mode === 'notes' ? 'MIDI input' : 'arrangement'}</span>}
    </fieldset>
  </main>;
}
