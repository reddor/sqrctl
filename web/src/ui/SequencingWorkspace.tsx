import { useEffect, useMemo, useRef, useState } from 'react';
import { controlMidiNode, useEditor } from '../editor/store';
import { splitWave, type WaveTarget } from '../editor/waves';
import { droppedSound, isSoundDrag } from '../editor/sampleDrag';
import { bankFor, clipDropBeat, deleteClipSelection, deletePatternOperations, dropSlotOperations, musicalId, newPattern, PATTERN_MIME, placeClipOperations, placeClipSelection, sequencingLanes, updateClipOperations, type ArrangementClip, type ClipSelection, type PatternDrag } from '../editor/sequencing';
import { fitTimeline, nextClipGap, timelineZoom } from '../editor/timeline';
import type { EngineNode, Operation } from '../editor/types';
import { ArrangementTimeline, type ClipAction } from './ArrangementTimeline';
import { ArrangementLibrary } from './ArrangementLibrary';
import { LiveGrid } from './LiveGrid';
import { LiveSelectionTools } from './LiveSelectionTools';
import { useLiveSelection } from './useLiveSelection';
import type { Slot } from '../editor/liveSlots';
import { DeletePatternDialog } from './DeletePatternDialog';
import { SignalChainEditor } from './SignalChainEditor';
import './sequencing.css';

function NumberEdit({ label, value, change, min = 0, step = .25 }: { label: string; value: number; change: (value: number) => void; min?: number; step?: number }) {
  const display = Number(value.toFixed(6));
  return <label>{label}<input key={value} aria-label={label} type="number" min={min} step={step} defaultValue={display} onBlur={e => { const next = e.currentTarget.valueAsNumber; e.currentTarget.value = String(display); if (Number.isFinite(next) && next >= min && next !== display) change(next); }} onKeyDown={e => { if (e.key === 'Escape') e.currentTarget.value = String(display); if (e.key === 'Enter' || e.key === 'Escape') e.currentTarget.blur(); }} /></label>;
}
function dragPattern(event: React.DragEvent, value: PatternDrag) {
  event.dataTransfer.setData(PATTERN_MIME, JSON.stringify(value)); event.dataTransfer.effectAllowed = 'copyMove';
}
export function SequencingWorkspace() {
  const document = useEditor(s => s.document), view = useEditor(s => s.workspace), connected = useEditor(s => s.connected);
  const status = useEditor(s => s.engineStatus);
  const busy = useEditor(s => s.sequenceBusy);
  const midiTarget = useEditor(s => controlMidiNode(s)?.id);
  const dragRef = useRef<PatternDrag | null>(null);
  const fileInput = useRef<HTMLInputElement>(null), pendingWave = useRef<WaveTarget>({});
  const importing = useEditor(s => s.importingSample);
  const [waveDrop, setWaveDrop] = useState<WaveTarget | null>(null);
  const startDrag = (event: React.DragEvent, value: PatternDrag) => { dragRef.current = value; dragPattern(event, value); };
  const [quantization, setQuantization] = useState(4), [snap, setSnap] = useState(1), [preferredZoom, setZoom] = useState<number | null>(24);
  const [libraryOpen, setLibraryOpen] = useState(false), [moreTools, setMoreTools] = useState(false);
  const libraryButton = useRef<HTMLButtonElement>(null);
  const [reveal, setReveal] = useState<{ nodeId?: string; beat?: number } | null>(null);
  const closeLibrary = () => {
    setLibraryOpen(false);
    if (libraryOpen) libraryButton.current?.focus({ preventScroll: true });
  };
  useEffect(() => { setLibraryOpen(false); setMoreTools(false); setReveal(null); }, [view]);
  const stage = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!libraryOpen) return;
    const timeline = stage.current?.querySelector<HTMLElement>('.timeline-scroll');
    if (timeline) timeline.inert = true;
    const resize = () => { if (!libraryButton.current?.offsetWidth) setLibraryOpen(false); };
    window.addEventListener('resize', resize);
    return () => {
      if (timeline) timeline.inert = false;
      window.removeEventListener('resize', resize);
    };
  }, [libraryOpen]);
  const [visibleRows, setVisibleRows] = useState(8);
  const [stageWidth, setStageWidth] = useState(0);
  const [timelineWidth, setTimelineWidth] = useState(0);
  const supportsSpeech = useEditor(s => s.types.has('sequencer.speech'));
  const lanes = useMemo(() => document ? sequencingLanes(document) : [], [document]);
  const live = useLiveSelection(lanes, view === 'live');
  const { transfer, setTransfer, actions, selected: slots } = live;
  const [deleting, setDeleting] = useState<PatternDrag | null>(null);
  const [soundLane, setSoundLane] = useState<string | null>(null);
  const followSound = (id: string) => {
    if (!document?.nodes.some(n => n.id === id && n.type === 'sequencer')) return;
    if (view === 'arrange') useEditor.getState().selectMidiTarget(id);
    if (soundLane) setSoundLane(id);
  };
  const chooseSlot = (next: Slot | null) => {
    live.setMulti(false);
    live.choose(next ? [next] : []);
    if (next) followSound(next.nodeId);
  };
  useEffect(() => { setDeleting(null); }, [view, document]);
  useEffect(() => {
    const element = stage.current;
    if (!element) return;
    const resize = new ResizeObserver(([entry]) => {
      if (!entry.contentRect.width) return;
      setVisibleRows(Math.max(8, Math.ceil((entry.contentRect.height - 120) / 44)));
      setStageWidth(entry.contentRect.width);
    });
    resize.observe(element);
    return () => resize.disconnect();
  }, [!!document, view, !!lanes.length]);
  const [arrangeSelection, setSelection] = useState<PatternDrag | null>(null);
  const [clipSelections, setClipSelections] = useState<ClipSelection[]>([]);
  const setClipSelection = (selection: ClipSelection | null) => setClipSelections(selection ? [selection] : []);
  const committedTake = useEditor(s => s.committedTake);
  const previousTake = useRef(committedTake);
  useEffect(() => {
    if (previousTake.current === committedTake) return;
    previousTake.current = committedTake;
    if (view !== 'arrange' || !committedTake) return;
    for (const lane of lanes) {
      const clip = bankFor(lane).clips.find(c => c.pattern === committedTake);
      if (!clip) continue;
      setSelection({ nodeId: lane.id, patternId: clip.pattern });
      setClipSelections([{ nodeId: lane.id, clipId: clip.id }]);
      setReveal({ nodeId: lane.id, beat: clip.beat });
      break;
    }
  }, [committedTake, lanes, view]);
  if (!document) return <main className="sequencing-workspace"><p className="sequence-empty">Connect to an engine to sequence patterns.</p></main>;
  const liveSlot = slots.length === 1 ? slots[0] : null;
  const multiple = view === 'live' && (slots.length > 1 || live.multi);
  const selectedNode = lanes.find(n => n.id === (view === 'live' ? liveSlot?.nodeId : arrangeSelection?.nodeId));
  const selectedBank = selectedNode && bankFor(selectedNode);
  const selectedId = liveSlot ? selectedBank?.slots[liveSlot.row] : arrangeSelection?.patternId;
  const selectedPattern = selectedBank?.patterns.find(p => p.id === selectedId);
  const selectedClips = clipSelections.filter(s => lanes.some(n => n.id === s.nodeId && bankFor(n).clips.some(c => c.id === s.clipId)));
  const clipSelection = selectedClips.length === 1 ? selectedClips[0] : null;
  const clipNode = lanes.find(n => n.id === clipSelection?.nodeId);
  const selectedClip = clipNode && bankFor(clipNode).clips.find(c => c.id === clipSelection?.clipId);
  const recording = !!status?.sequencing?.take && ['pending', 'recording', 'finishing'].includes(status.sequencing.take.state);
  const beat = status?.beat ?? 0;
  const beats = Math.max(32, Math.ceil((Math.max(beat, ...lanes.flatMap(n => bankFor(n).clips.map(c => c.beat + c.length))) + 8) / 4) * 4);
  const fitZoom = fitTimeline(beats, timelineWidth);
  const zoom = timelineZoom(preferredZoom ?? fitZoom, beats, timelineWidth);
  const minZoom = fitZoom / 16, maxZoom = timelineZoom(Infinity, beats, timelineWidth);
  const edit = (operations: Operation[], label: string) => { void useEditor.getState().sequenceEdit(operations, label); };
  const put = (node: EngineNode, data: Record<string, unknown>, label: string) => edit([{ op: 'node.data', id: node.id, data }], label);
  const report = (fn: () => void) => { try { fn(); } catch (error) { useEditor.getState().reportError(error); } };
  const locked = !connected || recording || busy || importing;
  const importWave = async (file: File | null, target: WaveTarget) => {
    if (locked) return;
    const result = await useEditor.getState().importWave(file, target);
    if (!result) return;
    const { nodeId, patternId, slot, clipId } = result;
    closeLibrary();
    if (view === 'live') chooseSlot({ nodeId, row: slot ?? 0 });
    else {
      setSelection(patternId ? { nodeId, patternId } : null);
      setClipSelection(clipId ? { nodeId, clipId } : null);
      setReveal({ nodeId, beat: target.beat });
    }
  };
  const chooseWave = (target: WaveTarget) => {
    pendingWave.current = target;
    fileInput.current?.click();
  };
  const fileDrag = (e: React.DragEvent) => {
    if (!isSoundDrag(e.dataTransfer)) return;
    e.preventDefault(); e.stopPropagation();
    if (locked) { e.dataTransfer.dropEffect = 'none'; return; }
    const element = e.target as Element;
    const cell = element.closest<HTMLElement>('[data-wave-target]') ??
      element.closest('.timeline-scroll')?.querySelector<HTMLElement>('.wave-destination .arrangement-track');
    const nodeId = cell?.dataset.waveTarget || undefined;
    const target: WaveTarget = view === 'live' ? { nodeId, slot: Number(cell?.dataset.row ?? 0) }
      : cell?.closest('.arrange-library') && nodeId ? { nodeId }
      : { nodeId, beat: cell?.classList.contains('arrangement-track')
        ? clipDropBeat((e.clientX - cell.getBoundingClientRect().left) / zoom, 0, snap) : 0 };
    if (e.type === 'dragover') {
      e.dataTransfer.dropEffect = 'copy';
      setWaveDrop(target);
    } else {
      setWaveDrop(null);
      void droppedSound(e.dataTransfer).then(file => importWave(file, target)).catch(useEditor.getState().reportError);
    }
  };
  const placePattern = (inGap: boolean) => {
    if (locked || !selectedNode || !selectedPattern) return;
    report(() => {
      const { id: nodeId } = selectedNode;
      const clips = bankFor(selectedNode).clips;
      const at = inGap ? nextClipGap(clips, beat, selectedPattern.length, snap) : Math.ceil(beat / 4) * 4;
      const ops = placeClipOperations(document, { nodeId, patternId: selectedPattern.id }, nodeId, at);
      const op = ops[0];
      if (op.op !== 'node.data') return;
      const placed = (op.data.clips as ArrangementClip[]).find(c => c.beat === at)!;
      void useEditor.getState().sequenceEdit(ops, inGap ? 'Place clip in next gap' : 'Add clip at playhead').then(ok => {
        if (ok) { setClipSelection({ nodeId, clipId: placed.id }); setReveal({ nodeId, beat: at }); }
      });
    });
  };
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
    if (node.type === 'sequencer.wave') { chooseWave({ nodeId: node.id, slot }); return; }
    const data = structuredClone(bankFor(node)), pattern = newPattern(node.type, data.patterns.length + 1, data.patterns[0]?.points?.[0]?.values.length ?? data.idle?.length ?? 1);
    if (data.patterns.length >= 64) { useEditor.getState().reportError('This lane already has 64 patterns. Delete a pattern first.'); return; }
    data.patterns.push(pattern);
    const index = slot ?? (data.slots.indexOf(null) >= 0 ? data.slots.indexOf(null) : data.slots.length);
    if (index >= 128) { useEditor.getState().reportError('Live supports up to 128 scenes. Clear a slot first.'); return; }
    while (data.slots.length <= index) data.slots.push(null);
    data.slots[index] = pattern.id;
    if (await useEditor.getState().sequenceEdit([{ op: 'node.data', id: node.id, data }], 'Add pattern')) {
      closeLibrary();
      if (view === 'live') chooseSlot({ nodeId: node.id, row: index });
      else setSelection({ nodeId: node.id, patternId: pattern.id });
      setClipSelection(null);
      useEditor.getState().openPattern(node.id, pattern.id);
    }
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
    if (ok) { chooseSlot(null); setSelection(current => current?.nodeId === node.id && current.patternId === id ? null : current); setClipSelection(null); }
  };
  const changeClip = (changes: Partial<ArrangementClip>) => {
    if (!clipNode || !selectedClip) return;
    report(() => edit(updateClipOperations(clipNode, selectedClip.id, changes), 'Edit arrangement clip'));
  };
  const renderLaneName = (node: EngineNode) => {
    const reveal = () => {
      const editor = useEditor.getState();
      editor.navigateToGroup(node.parent);
      editor.select(node.id);
      editor.setWorkspace('patch');
    };
    const name = node.name || node.type;
    if (node.type === 'sequencer.wave' || node.type === 'sequencer.speech' || (node.type === 'automation' && view === 'arrange')) {
      return <button onClick={reveal} title="Reveal in Patch">{name}</button>;
    }
    const active = midiTarget === node.id;
    return <button className="lane-name" aria-label={`Select lane ${node.name || node.id}`} aria-pressed={active}
      title={node.type === 'sequencer' ? `${name} · Select for keyboard and edit sound · Double-click to reveal in Patch` : 'Double-click to reveal in Patch'}
      onClick={() => {
        useEditor.getState().selectMidiTarget(node.id);
        if (node.type === 'sequencer') setSoundLane(node.id);
      }} onDoubleClick={reveal}>
      <span>{name}</span>{active && '♫'}
    </button>;
  };
  const requestDelete = () => {
    if (!locked && selectedNode && selectedPattern) setDeleting({ nodeId: selectedNode.id, patternId: selectedPattern.id });
  };
  const assignSlot = (id: string) => {
    if (!liveSlot || !selectedNode || selectedPattern || !id || locked) return;
    report(() => edit(dropSlotOperations(document, { nodeId: selectedNode.id, patternId: id }, selectedNode.id, liveSlot.row), 'Assign Live slot'));
  };
  return <main className={`sequencing-workspace ${view === 'live' ? 'live-workspace' : ''}`} onDragEnd={() => { dragRef.current = null; }} onKeyDown={e => {
    const target = e.target as Element, modifier = e.ctrlKey || e.metaKey;
    if (target.closest('input, textarea, select, [contenteditable="true"], dialog')) return;
    if (!recording && modifier && e.key.toLowerCase() === 'z') {
      e.preventDefault();
      void (e.shiftKey ? useEditor.getState().redo() : useEditor.getState().undo());
      return;
    }
    if (view !== 'live' || target.closest('.sound-strip, .chain-menu')) return;
    if (e.key === 'Escape') {
      e.preventDefault();
      if (transfer) {
        live.grid.current?.querySelector<HTMLButtonElement>('.transfer-anchor .clip-name')?.focus({ preventScroll: true });
        setTransfer(null);
      } else live.clear();
    } else if (modifier && e.key.toLowerCase() === 'a') {
      e.preventDefault();
      live.selectAll();
    } else if (['Delete', 'Backspace'].includes(e.key)) {
      e.preventDefault();
      if (locked || e.repeat) return;
      if (multiple && actions.channels.length) void live.edit();
      else if (!multiple && selectedPattern) requestDelete();
    }
  }} aria-label={view === 'live' ? 'Live sequencer' : 'Arrangement sequencer'}
    onDragOverCapture={fileDrag} onDropCapture={fileDrag}
    onDragLeave={e => { if (!e.currentTarget.contains(e.relatedTarget as Node | null)) setWaveDrop(null); }}>
    <input type="file" hidden accept=".wav,audio/wav" aria-label="Import Wave file" ref={fileInput} onChange={e => {
      const file = e.target.files?.[0]; e.target.value = '';
      if (file) void importWave(file, pendingWave.current);
    }} />
    {(waveDrop || importing) && <div className="wave-drop-hint" role="status">{importing ? 'Loading WAV…' :
      (lanes.find(n => n.id === waveDrop?.nodeId)?.name || (waveDrop?.nodeId ? 'Wave' : 'New Wave lane')) +
      (waveDrop?.slot !== undefined ? ' · Scene ' + (waveDrop.slot + 1) : waveDrop?.beat === undefined ? ' · Add pattern' : ' · Beat ' + Number(waveDrop.beat.toFixed(3)))}</div>}
    <div className={`sequence-tools${moreTools ? ' expanded' : ''}`}>
      {view === 'arrange' && !!lanes.length && <button className="patterns-toggle" ref={libraryButton} aria-controls="pattern-library" aria-expanded={libraryOpen}
        onClick={() => libraryOpen ? closeLibrary() : setLibraryOpen(true)}>Patterns</button>}
      <strong className="sequence-title">{view === 'live' ? 'Live' : 'Arrange'}</strong>
      <span className="sequence-position">{Math.floor(beat / 4) + 1}.{Math.floor(beat % 4) + 1} · 4/4</span>
      <label className="sequence-launch">Launch<select aria-label="Launch quantization" value={quantization} onChange={e => setQuantization(Number(e.target.value))}>{[[0, 'Now'], [1, '1 beat'], [4, '1 bar'], [8, '2 bars']].map(([v, label]) => <option key={v} value={v}>{label}</option>)}</select></label>
      {view === 'live' && !!lanes.length && <button className="live-multi" aria-pressed={live.multi}
        title="Toggle several slots by tapping names. Ctrl/Cmd-click toggles slots and Shift-click selects a range."
        onClick={() => {
          setTransfer(null);
          if (!actions.channels.length) live.choose([]);
          live.setMulti(!live.multi);
        }}>Multi-select</button>}
      {view === 'arrange' && <><label>Snap<select aria-label="Arrangement snap" value={snap} onChange={e => setSnap(Number(e.target.value))}><option value={0}>Off</option><option value={.25}>¼ beat</option><option value={1}>1 beat</option><option value={4}>1 bar</option></select></label><label className="sequence-zoom">Zoom<input aria-label="Timeline zoom" aria-valuetext={`${Number(zoom.toPrecision(3))} pixels per beat`} type="range" min={Math.log2(minZoom)} max={Math.log2(maxZoom)} step="any" value={Math.log2(zoom)} onChange={e => setZoom(2 ** Number(e.target.value))} /></label><button aria-pressed={preferredZoom === null} onClick={() => setZoom(null)}>Fit track</button>
        <button className="locate-playhead" title="Show playhead in the timeline" onClick={() => setReveal({ beat })}>Locate</button></>}
      {!!lanes.length && <button className="sequence-more" aria-expanded={moreTools} onClick={() => setMoreTools(!moreTools)}>{moreTools ? 'Less' : 'More'}</button>}
      <div className="sequence-add">
      <button disabled={locked} onClick={() => void useEditor.getState().addStarterInstrument()}>Add instrument</button>
      {supportsSpeech && <button disabled={locked} onClick={() => void useEditor.getState().addStarterInstrument('speech')}>Add speech</button>}
      <button disabled={locked} onClick={() => void useEditor.getState().createNode('automation', [100, 100], 'root')}>Add automation</button>
      <button disabled={locked} title="Add a stereo Wave lane and mixer channel, or drop a WAV directly" onClick={() => void importWave(null, {})}>Add Wave</button>
      </div>
      <div className="sequence-global-actions">
        <button className="stop-all" aria-label="Stop all channels" disabled={!lanes.length || !connected || busy} title="Stop every sequencer and automation lane at the launch boundary, keeping the transport running" onClick={() => void useEditor.getState().launchPatterns(lanes.map(n => ({ nodeId: n.id, action: 'stop' })), quantization)}>■ Stop all<span> channels</span></button>
        <button aria-label="Return all to arrangement" disabled={!lanes.length || !connected || busy} onClick={() => void useEditor.getState().launchPatterns(lanes.map(n => ({ nodeId: n.id, action: 'return' })), quantization)}>↩ Return all<span> to arrangement</span></button>
      </div>
    </div>
    {!lanes.length ? <div className="sequence-empty">
      <h2>{view === 'live' ? 'Start a scene' : 'Start an arrangement'}</h2>
      <p>{view === 'live' ? 'Add an instrument, then double-click an empty slot to create a pattern or use ● to record one.' : 'Add an instrument, then use ● on its lane to record or ＋ in the pattern library to create a pattern.'}</p>
      <button className="primary" disabled={locked} onClick={() => void useEditor.getState().addStarterInstrument()}>＋ Start with an instrument</button>
      <button disabled={locked} onClick={() => chooseWave(view === 'live' ? { slot: 0 } : { beat: 0 })}>Drop a WAV here or choose a file</button>
    </div> : <div className="sequence-stage" ref={stage}>
      {view === 'live' ? <LiveGrid document={document} lanes={lanes} width={stageWidth} visibleRows={visibleRows} quantization={quantization}
        selection={live} waveDrop={waveDrop} choose={chooseSlot} add={addPattern} renderLaneName={renderLaneName} /> : <div className="arrange-layout" data-open={libraryOpen}>
        {libraryOpen && <div className="library-backdrop" onClick={closeLibrary} />}
        <ArrangementLibrary lanes={lanes} selected={arrangeSelection} disabled={locked} add={addPattern} startDrag={startDrag}
          open={libraryOpen} close={closeLibrary} select={pattern => {
            setSelection(pattern); followSound(pattern.nodeId); setClipSelection(null); setReveal({ nodeId: pattern.nodeId }); closeLibrary();
          }} />
        <ArrangementTimeline reveal={reveal} chooseWave={chooseWave} waveDrop={waveDrop} document={document} lanes={lanes} beat={beat} beats={beats} zoom={zoom} setZoom={setZoom} setWidth={setTimelineWidth} snap={snap} recording={recording} quantization={quantization} selected={selectedClips} select={(clips, pattern) => {
          setClipSelections(clips); if (pattern) setSelection(pattern);
          if (clips.length === 1) followSound(clips[0].nodeId);
        }} editSelection={editClipSelection} dragRef={dragRef} renderLaneName={renderLaneName} />
      </div>}
    </div>}
    {!!lanes.length && <fieldset className="sequence-selection" disabled={locked && !multiple}>
      {multiple ? <LiveSelectionTools selection={live} locked={locked} quantization={quantization}
        anchorName={transfer ? lanes.find(n => n.id === slots[0]?.nodeId)?.name : undefined} />
      : liveSlot && selectedNode && selectedBank && !selectedPattern ? <>
        <strong>{selectedNode.name || selectedNode.id} · Scene {liveSlot.row + 1}</strong>
        <button className="primary" onClick={() => void addPattern(selectedNode, liveSlot.row)}>{selectedNode.type === 'sequencer.wave' ? 'Choose WAV' : 'New pattern'}</button>
        {!!selectedBank.patterns.length && <label>Use existing
          <select aria-label="Assign existing pattern" value="" onChange={e => assignSlot(e.target.value)}>
            <option value="" disabled>Choose pattern…</option>
            {selectedBank.patterns.map(p => <option key={p.id} value={p.id}>{p.name}</option>)}
          </select>
        </label>}
        <button onClick={() => chooseSlot(null)}>Cancel</button>
      </> : liveSlot && transfer && selectedPattern ? <>
        <strong>{selectedPattern.name}</strong>
        <span role="status">{transfer === 'Copy' ? 'Choose an empty slot for an independent copy.' : 'Choose an empty slot to move this pattern.'}</span>
        <button onClick={() => setTransfer(null)}>Cancel</button>
      </> : view === 'arrange' && selectedClips.length > 1 ? <>
        <strong role="status">{selectedClips.length} clips selected</strong>
        <button onClick={() => editClipSelection('duplicate', selectedClips)}>Duplicate selection</button>
        <button onClick={() => editClipSelection('delete', selectedClips)}>Delete selection</button>
        <button onClick={() => setClipSelections([])}>Clear selection</button>
        <span className="muted">Drag or use arrow keys to move the selection together.</span>
      </> : view === 'arrange' && selectedClip && clipNode ? <>
        <strong>{bankFor(clipNode).patterns.find(p => p.id === selectedClip.pattern)?.name}</strong>
        <button className="edit-pattern" onClick={() => useEditor.getState().openPattern(clipNode.id, selectedClip.pattern)}>Edit pattern</button>
        <NumberEdit label="Start beat" value={selectedClip.beat} change={beat => changeClip({ beat })} />
        <NumberEdit label="Clip length" value={selectedClip.length} min={.015625} change={length => changeClip({ length })} />
        <NumberEdit label="Offset" value={selectedClip.offset ?? 0} change={offset => changeClip({ offset })} />
        {(clipNode.type === 'sequencer' || clipNode.type === 'sequencer.speech') && <NumberEdit label="Transpose" value={selectedClip.transpose ?? 0} min={-127} step={1} change={transpose => changeClip({ transpose })} />}
        <label className="sequence-check"><input type="checkbox" checked={selectedClip.loop !== false} onChange={e => changeClip({ loop: e.target.checked })} />Loop</label>
        {clipNode.type === 'sequencer.wave' && <button title="Split at the playhead using the snap grid" onClick={() =>
          report(() => put(clipNode, splitWave(bankFor(clipNode), selectedClip, clipDropBeat(beat, 0, snap)), 'Split Wave clip'))}>Split</button>}
        <button disabled={!connected || recording} onClick={() => report(() => edit(placeClipOperations(document, { nodeId: clipNode.id, patternId: selectedClip.pattern, clipId: selectedClip.id }, clipNode.id, selectedClip.beat + selectedClip.length, true), 'Duplicate clip'))}>Duplicate</button>
        <button disabled={!connected || recording} onClick={() => { const data = structuredClone(bankFor(clipNode)), pattern = data.patterns.find(p => p.id === selectedClip.pattern); if (!pattern) return; const unique = { ...pattern, id: musicalId(), name: `${pattern.name} variation` }; data.patterns.push(unique); data.clips = data.clips.map(c => c.id === selectedClip.id ? { ...c, pattern: unique.id } : c); put(clipNode, data, 'Make clip unique'); }}>Make unique</button>
        <button disabled={!connected || recording} onClick={() => { const data = bankFor(clipNode); put(clipNode, { ...data, clips: data.clips.filter(c => c.id !== selectedClip.id) }, 'Delete clip'); setClipSelection(null); }}>Delete clip</button>
      </> : selectedNode && selectedPattern ? <>
        <strong title={selectedPattern.name}>{selectedPattern.name}</strong>
        <span>{selectedNode.name || selectedNode.type}{liveSlot && ` · Scene ${liveSlot.row + 1}`} · {Number(selectedPattern.length.toFixed(5))} beats</span>
        <button className="edit-pattern" onClick={() => useEditor.getState().openPattern(selectedNode.id, selectedPattern.id)}>Edit</button>
        {liveSlot && <>
          <button onClick={() => setTransfer('Move')}>Move slot</button>
          <button onClick={() => setTransfer('Copy')}>Copy slot</button>
          <button title="Keep the pattern and all other uses" onClick={() => {
            const data = structuredClone(bankFor(selectedNode)); data.slots[liveSlot.row] = null;
            put(selectedNode, data, 'Clear Live slot');
          }}>Clear slot</button>
        </>}
        <button onClick={duplicatePattern}>Duplicate pattern</button>
        {view === 'arrange' && <button className="primary" title="Find the first free interval at or after the playhead using the snap grid" onClick={() => placePattern(true)}>Place in next gap</button>}
        <button title="Place on the first bar boundary at or after the playhead" onClick={() => placePattern(false)}>Place at playhead</button>
        <button className="delete-pattern" title="Review affected slots and clips" onClick={requestDelete}>Delete pattern…</button>
        {selectedNode.type === 'automation' && (bankFor(selectedNode).idle ?? [0]).map((value, channel, values) => <NumberEdit key={channel} label={values.length > 1 ? `Idle ch ${channel + 1}` : 'Idle value'} value={value} min={-1e9} change={value => { const data = bankFor(selectedNode); put(selectedNode, { ...data, idle: values.map((old, i) => i === channel ? value : old) }, 'Set automation idle value'); }} />)}
      </> : <span className="muted">{view === 'live' ? '▶ Launch · Click a name to select · Ctrl/Cmd-click to toggle · Shift-click for a range · ＋ Create · ● Record MIDI' : '● Record MIDI on a lane · Select a pattern to place it, or select a clip to edit it.'}</span>}
      {recording && <span className="recording-state" role="status">{status?.sequencing?.take?.state === 'pending' ? '◷ Recording starts next bar' : status?.sequencing?.take?.mode === 'notes' ? '● Recording MIDI input' : '● Recording arrangement'}</span>}
    </fieldset>}
    {soundLane && lanes.some(n => n.id === soundLane && n.type === 'sequencer') &&
      <SignalChainEditor key={soundLane} lane={soundLane} locked={locked} onSelectLane={setSoundLane} />}
    {deleting && selectedNode && selectedPattern && deleting.nodeId === selectedNode.id && deleting.patternId === selectedPattern.id &&
      <DeletePatternDialog node={selectedNode} pattern={selectedPattern} disabled={locked} close={() => setDeleting(null)}
        remove={() => { setDeleting(null); void deletePattern(selectedNode, selectedPattern.id); }} />}
  </main>;
}
