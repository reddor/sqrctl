import { useEffect, useRef, useState } from 'react';
import { WavePreview } from './WavePreview';
import type { WaveTarget } from '../editor/waves';
import { bankFor, dropSlotOperations, liveSceneRows, PATTERN_MIME, sceneActions, type LanePlayback, type PatternDrag } from '../editor/sequencing';
import { automationWidth, previewLiveSlots, slotKey, type Slot } from '../editor/liveSlots';
import type { LiveSelection } from './useLiveSelection';
import { useEditor } from '../editor/store';
import type { EngineDocument, EngineNode } from '../editor/types';

const CHANNEL_WIDTH = 120;

// Start on blank space only. Occupied cells keep native drag-and-drop, and
// touch gestures remain available for scrolling in both directions.
function useSlotBox(lanes: EngineNode[], selection: LiveSelection) {
  const box = useRef<{ column: number; row: number; last: HTMLTableCellElement; base: Slot[] } | null>(null);
  const finish = () => { box.current = null; };
  return {
    onPointerDown(e: React.PointerEvent<HTMLTableSectionElement>) {
      finish();
      if (e.pointerType === 'touch' || e.button !== 0 || selection.transfer) return;
      const target = e.target as Element;
      const cell = target.closest<HTMLTableCellElement>('td.vacant, td.live-spare-slot');
      if (!cell || target.closest('.slot-record, .slot-recording')) return;
      box.current = { column: cell.cellIndex - 1, row: Number(cell.dataset.row), last: cell,
        base: e.ctrlKey || e.metaKey || selection.multi ? selection.selected : [] };
    },
    onPointerMove(e: React.PointerEvent<HTMLTableSectionElement>) {
      const start = box.current, body = e.currentTarget;
      if (!start || !(e.buttons & 1)) return;
      const cell = body.ownerDocument.elementFromPoint(e.clientX, e.clientY)?.closest('td');
      if (!cell || !body.contains(cell) || cell === start.last) return;
      if (!body.hasPointerCapture(e.pointerId)) {
        body.setPointerCapture(e.pointerId);
        selection.grid.current?.focus({ preventScroll: true });
      }
      start.last = cell;
      const column = cell.cellIndex - 1;
      if (Math.min(start.column, column) >= lanes.length) { selection.choose(start.base); return; }
      const nodeId = (index: number) => lanes[Math.min(lanes.length - 1, index)].id;
      selection.selectRange({ nodeId: nodeId(start.column), row: start.row },
        { nodeId: nodeId(column), row: Number(cell.dataset.row) }, start.base);
    },
    onPointerUp: finish, onPointerCancel: finish, onLostPointerCapture: finish,
  };
}

function LaneStatus({ playback, playing, beat, kind }: { playback?: LanePlayback; playing: boolean; beat: number; kind: string }) {
  const queued = playback?.queued;
  const mode = playback?.mode;
  const state = mode === 1 ? playing ? 'Playing' : 'Paused' : mode === 2 ? 'Stopped' : 'Arrange';
  const action = queued?.mode === 1 ? 'Launch' : queued?.mode === 2 ? 'Stop' : 'Return';
  const remaining = queued?.start === undefined ? null : Math.max(0, Math.ceil(queued.start - beat));
  return <small className="lane-status" data-state={queued ? 'Queued' : state}>
    {queued ? `${action} ${remaining === null ? 'queued' : 'in ' + remaining + (remaining === 1 ? ' beat' : ' beats')}` : `${state} · ${kind}`}
  </small>;
}

export function LiveGrid({ document, lanes, width, visibleRows, quantization, selection, waveDrop, choose, add, renderLaneName }: {
  waveDrop: WaveTarget | null;
  document: EngineDocument;
  lanes: EngineNode[];
  width: number;
  visibleRows: number;
  quantization: number;
  selection: LiveSelection;
  choose: (slot: Slot) => void;
  add: (node: EngineNode, row?: number) => void;
  renderLaneName: (node: EngineNode) => React.ReactNode;
}) {
  const status = useEditor(s => s.engineStatus), playing = useEditor(s => s.playing);
  const connected = useEditor(s => s.connected), busy = useEditor(s => s.sequenceBusy);
  const recordTarget = useEditor(s => s.recordingTarget), take = status?.sequencing?.take;
  const armed = useEditor(s => s.recordArmed);
  const recording = !!take && ['pending', 'recording', 'finishing'].includes(take.state);
  const importing = useEditor(s => s.importingSample);
  const locked = !connected || recording || busy || importing;
  const beat = status?.beat ?? 0;
  const [extraRows, setExtraRows] = useState(8);
  const [dropTarget, setDropTarget] = useState<(Slot & { copy?: boolean }) | null>(null);
  const { grid: scroll, selected: slots, keys, transfer, multi } = selection;
  const box = useSlotBox(lanes, selection);
  const selected = slots[0], group = slots.length > 1 || multi;
  const [dragOrigin, setDragOrigin] = useState<Slot | null>(null);
  const endDrag = () => { setDragOrigin(null); setDropTarget(null); };
  const anchor = dragOrigin ?? (transfer ? selected : null);
  const movingGroup = group && anchor && keys.has(slotKey(anchor));
  const preview = movingGroup && dropTarget ? previewLiveSlots(lanes, slots, {
    anchor, target: dropTarget, copy: dropTarget.copy ?? transfer === 'Copy',
  }) : null;
  const targets = new Set((preview?.selection ?? (dropTarget ? [dropTarget] : [])).map(slotKey));
  useEffect(() => {
    setDropTarget(null);
    if (transfer) scroll.current?.querySelector<HTMLButtonElement>('.live-slot.transfer-anchor .clip-name')?.focus({ preventScroll: true });
  }, [transfer, scroll]);
  const rows = liveSceneRows(lanes, slots.reduce((count, s) => Math.max(count, s.row + 1), Math.max(extraRows, visibleRows)));
  const sceneWidth = width < 650 ? 94 : 132;
  const columns = Math.max(lanes.length + 1, Math.ceil((width - sceneWidth) / CHANNEL_WIDTH));
  const spareColumns = Array.from({ length: columns - lanes.length }, (_, i) => i);
  const channels = lanes.map(node => ({ node, name: node.name || node.id, bank: bankFor(node), playback: status?.sequencing?.lanes[node.id] }));
  const source = channels.find(c => c.node.id === selected?.nodeId);
  const patternId = source && selected && source.bank.slots[selected.row];
  const launch = useEditor(s => s.launchPatterns);
  const drop = (drag: PatternDrag, nodeId: string, row: number, copy: boolean) => {
    if (locked) return;
    const origin = drag.slot === undefined ? null : { nodeId: drag.nodeId, row: drag.slot };
    if (group && origin && keys.has(slotKey(origin))) {
      if (origin.nodeId === nodeId && origin.row === row) return;
      void selection.edit({ anchor: origin, target: { nodeId, row }, copy });
      return;
    }
    try {
      const operations = dropSlotOperations(document, drag, nodeId, row, copy);
      void useEditor.getState().sequenceEdit(operations, copy ? 'Copy Live slot' : 'Move Live slot')
        .then(ok => { if (ok) choose({ nodeId, row }); });
    } catch (error) { useEditor.getState().reportError(error); }
  };
  const jump = (index: number) => {
    const element = scroll.current!;
    element.scrollLeft = index * CHANNEL_WIDTH;
    element.querySelectorAll<HTMLButtonElement>('.live-lane-heading button')[index]?.focus({ preventScroll: true });
  };
  return <div ref={scroll} tabIndex={-1} className="live-scroll" onDragEnd={endDrag}
    onDragLeave={e => { if (!e.currentTarget.contains(e.relatedTarget as Node | null)) setDropTarget(null); }}>
    <table className="live-grid" style={{ width: sceneWidth + columns * CHANNEL_WIDTH }} aria-label="Pattern launcher">
      <colgroup><col style={{ width: sceneWidth }} /><col span={columns} style={{ width: CHANNEL_WIDTH }} /></colgroup>
      <thead><tr>
        <th className="scene-heading">Scenes
          <select aria-label="Jump to channel" value="" onChange={e => jump(Number(e.target.value))}>
            <option value="" disabled>Channel…</option>
            {channels.map(({ node, name }, i) => <option key={node.id} value={i}>{name}</option>)}
          </select>
        </th>
        {channels.map(({ node, playback }) => <th key={node.id} className={node.type === 'automation' ? 'automation-lane' : node.type === 'sequencer.wave' ? 'wave-lane' : ''}>
          <div className="live-lane-heading">{renderLaneName(node)}</div>
          <LaneStatus playback={playback} playing={playing} beat={beat} kind={node.type === 'sequencer' ? 'MIDI' : node.type === 'sequencer.wave' ? 'Wave' : node.type === 'sequencer.speech' ? 'Speech' : 'CV'} />
        </th>)}
        {spareColumns.map(i => <th key={`spare-${i}`} className="live-spare" aria-label={i === 0 ? 'Add a channel' : 'Space for another channel'}>
          {i === 0 && <button className="add-live-channel" disabled={locked} title="Add an instrument with a sequencer channel" onClick={() => void useEditor.getState().addStarterInstrument()}>＋ Add channel</button>}
        </th>)}
      </tr></thead>
      <tbody {...box} onKeyDown={e => {
        if (e.altKey || e.ctrlKey || e.metaKey) return;
        const cell = (e.target as Element).closest('td');
        if (!cell) return;
        const row = (cell.parentElement as HTMLTableRowElement).sectionRowIndex;
        const column = cell.cellIndex;
        const dx = Number(e.key === 'ArrowRight') - Number(e.key === 'ArrowLeft');
        const dy = Number(e.key === 'ArrowDown') - Number(e.key === 'ArrowUp');
        if (!dx && !dy) return;
        e.preventDefault();
        const next = e.currentTarget.rows[row + dy]?.cells[column + dx];
        const target = next?.querySelector<HTMLButtonElement>('.clip-name, .slot-destination:enabled, .empty-slot:enabled, .slot-recording:enabled');
        if (e.shiftKey && target && !transfer) {
          selection.select({ nodeId: channels[column + dx - 1].node.id, row: row + dy }, e, { nodeId: channels[column - 1].node.id, row });
        }
        target?.focus({ preventScroll: true });
        target?.scrollIntoView({ block: 'nearest', inline: 'nearest' });
      }}>{Array.from({ length: rows }, (_, row) => {
        const filled = channels.filter(c => c.bank.slots[row]).length;
        const stops = channels.length - filled;
        const description = `${filled} to launch · ${stops} to stop`;
        return <tr key={row}>
          <th><button className={`scene-launch${filled ? '' : ' empty-scene'}`} disabled={!connected || busy} aria-label={`Launch scene ${row + 1}`}
            aria-description={description} title={description} onClick={() => void launch(sceneActions(lanes, row), quantization)}>
            <span>{filled ? '▶' : '■'} Scene {row + 1}</span>
            <small>{filled ? `${filled} play${stops ? ' · ' + stops + ' stop' : ''}` : 'Stop all'}</small>
          </button></th>
          {channels.map(({ node, name, bank, playback }) => {
            const id = bank.slots[row], pattern = bank.patterns.find(p => p.id === id);
            const active = playback?.mode === 1 && playback.patternId === id;
            const queued = playback?.queued?.mode === 1 && playback.queued.patternId === id;
            const recordingHere = recording && recordTarget?.nodeId === node.id && recordTarget.slot === row;
            const target = { nodeId: node.id, row };
            const key = slotKey(target), isSelected = keys.has(key);
            const canReceive = source?.node.type === node.type && (node.type !== 'automation' || automationWidth(source.bank) === automationWidth(bank));
            const classes = ['live-slot', node.type === 'automation' && 'automation-lane', pattern ? 'occupied' : 'vacant',
              active && (playing ? 'playing' : 'paused'), queued && 'queued', targets.has(key) && (preview?.error ? 'drop-blocked' : 'drop-target'), isSelected && 'selected',
              transfer && selected && key === slotKey(selected) && 'transfer-anchor',
              waveDrop?.nodeId === node.id && waveDrop.slot === row && 'drop-target'];
            const selecting = (e: React.MouseEvent | React.KeyboardEvent) => multi || e.ctrlKey || e.metaKey || e.shiftKey;
            const select = (e: React.MouseEvent | React.KeyboardEvent) => {
              if (selecting(e)) { selection.select(target, e); return; }
              if (node.type === 'sequencer') useEditor.getState().selectMidiTarget(node.id);
              choose(target);
            };
            const wave = node.type === 'sequencer.wave';
            return <td key={node.id} data-row={row} data-wave-target={wave ? node.id : ''} className={classes.filter(Boolean).join(' ') + (wave ? ' wave-lane' : '')}
              onDragOver={e => {
                if (locked || !e.dataTransfer.types.includes(PATTERN_MIME)) return;
                e.preventDefault();
                const copy = e.ctrlKey || e.metaKey;
                if (!dropTarget || slotKey(dropTarget) !== key || dropTarget.copy !== copy) setDropTarget({ ...target, copy });
                e.dataTransfer.dropEffect = copy ? 'copy' : 'move';
              }}
              onDrop={e => {
                e.preventDefault(); endDrag();
                let drag: PatternDrag;
                try { drag = JSON.parse(e.dataTransfer.getData(PATTERN_MIME)); } catch { return; }
                if (drag && typeof drag.nodeId === 'string' && typeof drag.patternId === 'string') drop(drag, node.id, row, e.ctrlKey || e.metaKey);
              }}>
              {recordingHere ? <button className="slot-recording" aria-label={`${take?.state === 'pending' ? 'Cancel queued recording' : 'Finish recording'} in ${name}, scene ${row + 1}`} disabled={busy}
                onClick={() => void useEditor.getState().finishRecording()}>{take?.state === 'pending' ? '◷ Next bar…' : '■ Recording…'}</button>
              : pattern ? <div className="live-slot-line" draggable={!locked} onDragStart={e => {
                setDragOrigin(target);
                e.dataTransfer.setData(PATTERN_MIME, JSON.stringify({ nodeId: node.id, patternId: pattern.id, slot: row }));
                e.dataTransfer.effectAllowed = 'copyMove';
              }}>
                <button className="clip-launch" disabled={!connected || busy} aria-label={`Launch ${pattern.name} on ${name}`}
                  title={queued ? 'Queued for next launch boundary' : active ? 'Retrigger pattern' : 'Launch pattern'}
                  onClick={() => void launch([{ nodeId: node.id, patternId: pattern.id, loop: pattern.loop ?? true }], quantization)}>{queued ? '◷' : '▶'}</button>
                <button className="clip-name" title={`${pattern.name} · Ctrl/Cmd-click to toggle · Shift-click for a range`} aria-label={`Select ${pattern.name} on ${name}`} aria-pressed={isSelected}
                  onClick={select} onDoubleClick={e => { if (!selecting(e)) useEditor.getState().openPattern(node.id, pattern.id); }}
                  onKeyDown={e => { if (e.key === 'Enter') { e.preventDefault(); select(e); if (!selecting(e)) useEditor.getState().openPattern(node.id, pattern.id); } }}>
                  <span>{pattern.name}</span>
                  {wave && <WavePreview pattern={pattern} />}
                  <small>{queued ? 'Queued' : active ? playing ? 'Playing' : 'Paused' : `${Number((pattern.length / 4).toFixed(2))} bar${pattern.length === 4 ? '' : 's'}`}</small>
                </button>
                {active && <span className="clip-progress" style={{ width: `${Math.max(0, ((beat - (playback?.start ?? 0)) % pattern.length) / pattern.length) * 100}%` }} />}
              </div> : transfer && selected && patternId ? <button className="slot-destination" disabled={locked || !canReceive}
                aria-label={`${transfer} to ${name}, scene ${row + 1}`}
                onPointerEnter={() => setDropTarget(target)} onPointerLeave={() => setDropTarget(null)}
                onFocus={() => setDropTarget(target)} onBlur={() => setDropTarget(null)}
                onClick={() => drop({ nodeId: selected.nodeId, patternId, slot: selected.row }, node.id, row, transfer === 'Copy')}>
                {canReceive ? `${transfer} here` : '—'}
              </button> : <div className="empty-slot-actions">
                {node.type === 'sequencer' && <button className="slot-record" aria-label={`Record MIDI in ${name}, scene ${row + 1}`}
                  title="Record a new pattern at the next bar · starts playback" disabled={locked || armed} onClick={() => void useEditor.getState().recordSlot(node.id, row)}>●</button>}
                <button className="empty-slot" aria-label={`Create pattern in ${name}, scene ${row + 1}`} disabled={locked}
                  title="Select to create or assign a pattern" onDoubleClick={e => { if (!selecting(e)) add(node, row); }} onClick={select}
                  onKeyDown={e => { if (e.key === 'Enter') { e.preventDefault(); if (selecting(e)) select(e); else add(node, row); } }}>＋</button>
              </div>}
            </td>;
          })}
          {spareColumns.map(i => <td key={`spare-${i}`} data-row={row} data-wave-target="" className="live-spare live-spare-slot" />)}
        </tr>;
      })}</tbody>
      <tfoot><tr>
        <th><button aria-label="More scenes" onClick={() => setExtraRows(rows + 4)} disabled={rows >= 128}>＋ More<span> scenes</span></button></th>
        {channels.map(({ node, name }) => <td key={node.id}><div className="lane-actions">
          <button aria-label={`Stop lane ${name}`} disabled={!connected || busy} title="Stop this channel, overriding the arrangement" onClick={() => void launch([{ nodeId: node.id, action: 'stop' }], quantization)}>■</button>
          <button aria-label={`Return ${name} to arrangement`} disabled={!connected || busy} title="Follow the arrangement" onClick={() => void launch([{ nodeId: node.id, action: 'return' }], quantization)}>↩</button>
          <button aria-label={`Add pattern to ${name}`} title="Add pattern" onClick={() => add(node)} disabled={locked}>＋</button>
        </div></td>)}
        {spareColumns.map(i => <td key={`spare-${i}`} className="live-spare" />)}
      </tr></tfoot>
    </table>
    {preview?.error && <span className="live-drop-error" role="status">{preview.error}</span>}
  </div>;
}
