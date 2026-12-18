import { useEffect, useRef, useState } from 'react';
import { WavePreview } from './WavePreview';
import type { WaveTarget } from '../editor/waves';
import { bankFor, dropSlotOperations, liveSceneRows, PATTERN_MIME, sceneActions, type LanePlayback, type PatternDrag } from '../editor/sequencing';
import { useEditor } from '../editor/store';
import type { EngineDocument, EngineNode } from '../editor/types';

const CHANNEL_WIDTH = 120;
export type Slot = { nodeId: string; row: number };
export type SlotAction = 'Move' | 'Copy';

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

export function LiveGrid({ document, lanes, width, visibleRows, quantization, selected, waveDrop, choose, transfer, add, renderLaneName }: {
  waveDrop: WaveTarget | null;
  document: EngineDocument;
  lanes: EngineNode[];
  width: number;
  visibleRows: number;
  quantization: number;
  selected: Slot | null;
  choose: (slot: Slot) => void;
  transfer: SlotAction | null;
  add: (node: EngineNode, row?: number) => void;
  renderLaneName: (node: EngineNode) => React.ReactNode;
}) {
  const status = useEditor(s => s.engineStatus), playing = useEditor(s => s.playing);
  const connected = useEditor(s => s.connected), busy = useEditor(s => s.sequenceBusy);
  const recordTarget = useEditor(s => s.recordingTarget), take = status?.sequencing?.take;
  const recording = !!take && ['pending', 'recording', 'finishing'].includes(take.state);
  const locked = !connected || recording || busy;
  const beat = status?.beat ?? 0;
  const [extraRows, setExtraRows] = useState(8);
  const [dropTarget, setDropTarget] = useState<Slot | null>(null);
  const scroll = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (transfer) scroll.current?.querySelector<HTMLButtonElement>('.live-slot.selected .clip-name')?.focus({ preventScroll: true });
  }, [transfer]);
  const rows = liveSceneRows(lanes, Math.max(extraRows, visibleRows, (selected?.row ?? -1) + 1));
  const sceneWidth = width < 650 ? 94 : 132;
  const columns = Math.max(lanes.length + 1, Math.ceil((width - sceneWidth) / CHANNEL_WIDTH));
  const spareColumns = Array.from({ length: columns - lanes.length }, (_, i) => i);
  const channels = lanes.map(node => ({ node, name: node.name || node.id, bank: bankFor(node), playback: status?.sequencing?.lanes[node.id] }));
  const source = channels.find(c => c.node.id === selected?.nodeId);
  const patternId = source && selected && source.bank.slots[selected.row];
  const launch = useEditor(s => s.launchPatterns);
  const drop = (drag: PatternDrag, nodeId: string, row: number, copy: boolean) => {
    if (locked) return;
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
  return <div ref={scroll} className="live-scroll" onDragEnd={() => setDropTarget(null)}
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
          <LaneStatus playback={playback} playing={playing} beat={beat} kind={node.type === 'sequencer' ? 'MIDI' : node.type === 'sequencer.wave' ? 'Wave' : 'CV'} />
        </th>)}
        {spareColumns.map(i => <th key={`spare-${i}`} className="live-spare" aria-label={i === 0 ? 'Add a channel' : 'Space for another channel'}>
          {i === 0 && <button className="add-live-channel" disabled={locked} title="Add an instrument with a sequencer channel" onClick={() => void useEditor.getState().addStarterInstrument()}>＋ Add channel</button>}
        </th>)}
      </tr></thead>
      <tbody onKeyDown={e => {
        if (e.altKey || e.ctrlKey || e.metaKey || e.shiftKey) return;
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
            const matches = (slot: Slot | null) => slot?.nodeId === node.id && slot.row === row;
            const canReceive = source?.node.type === node.type && (node.type !== 'automation' ||
              (source.bank.patterns[0]?.points?.[0]?.values.length ?? source.bank.idle?.length ?? 1) === (bank.patterns[0]?.points?.[0]?.values.length ?? bank.idle?.length ?? 1));
            const classes = ['live-slot', node.type === 'automation' && 'automation-lane', pattern ? 'occupied' : 'vacant',
              active && (playing ? 'playing' : 'paused'), queued && 'queued', matches(dropTarget) && 'drop-target', matches(selected) && 'selected',
              waveDrop?.nodeId === node.id && waveDrop.slot === row && 'drop-target'];
            const select = () => { if (node.type === 'sequencer') useEditor.getState().selectMidiTarget(node.id); choose(target); };
            const wave = node.type === 'sequencer.wave';
            return <td key={node.id} data-row={row} data-wave-target={wave ? node.id : ''} className={classes.filter(Boolean).join(' ') + (wave ? ' wave-lane' : '')}
              onDragOver={e => {
                if (locked || !e.dataTransfer.types.includes(PATTERN_MIME)) return;
                e.preventDefault(); setDropTarget(target); e.dataTransfer.dropEffect = e.ctrlKey || e.metaKey ? 'copy' : 'move';
              }}
              onDrop={e => {
                e.preventDefault(); setDropTarget(null);
                let drag: PatternDrag;
                try { drag = JSON.parse(e.dataTransfer.getData(PATTERN_MIME)); } catch { return; }
                if (drag && typeof drag.nodeId === 'string' && typeof drag.patternId === 'string') drop(drag, node.id, row, e.ctrlKey || e.metaKey);
              }}>
              {recordingHere ? <button className="slot-recording" aria-label={`${take?.state === 'pending' ? 'Cancel queued recording' : 'Finish recording'} in ${name}, scene ${row + 1}`} disabled={busy}
                onClick={() => void useEditor.getState().finishRecording()}>{take?.state === 'pending' ? '◷ Next bar…' : '■ Recording…'}</button>
              : pattern ? <div className="live-slot-line" draggable={!locked} onDragStart={e => {
                e.dataTransfer.setData(PATTERN_MIME, JSON.stringify({ nodeId: node.id, patternId: pattern.id, slot: row }));
                e.dataTransfer.effectAllowed = 'copyMove';
              }}>
                <button className="clip-launch" disabled={!connected || busy} aria-label={`Launch ${pattern.name} on ${name}`}
                  title={queued ? 'Queued for next launch boundary' : active ? 'Retrigger pattern' : 'Launch pattern'}
                  onClick={() => void launch([{ nodeId: node.id, patternId: pattern.id, loop: pattern.loop ?? true }], quantization)}>{queued ? '◷' : '▶'}</button>
                <button className="clip-name" title={pattern.name} aria-label={`Select ${pattern.name} on ${name}`} aria-pressed={matches(selected)}
                  onClick={select} onDoubleClick={() => useEditor.getState().openPattern(node.id, pattern.id)}
                  onKeyDown={e => { if (e.key === 'Enter') { e.preventDefault(); select(); useEditor.getState().openPattern(node.id, pattern.id); } }}>
                  <span>{pattern.name}</span>
                  {wave && <WavePreview pattern={pattern} />}
                  <small>{queued ? 'Queued' : active ? playing ? 'Playing' : 'Paused' : `${Number((pattern.length / 4).toFixed(2))} bar${pattern.length === 4 ? '' : 's'}`}</small>
                </button>
                {active && <span className="clip-progress" style={{ width: `${Math.max(0, ((beat - (playback?.start ?? 0)) % pattern.length) / pattern.length) * 100}%` }} />}
              </div> : transfer && selected && patternId ? <button className="slot-destination" disabled={locked || !canReceive}
                aria-label={`${transfer} to ${name}, scene ${row + 1}`}
                onClick={() => drop({ nodeId: selected.nodeId, patternId, slot: selected.row }, node.id, row, transfer === 'Copy')}>
                {canReceive ? `${transfer} here` : '—'}
              </button> : <div className="empty-slot-actions">
                {node.type === 'sequencer' && <button className="slot-record" aria-label={`Record MIDI in ${name}, scene ${row + 1}`}
                  title="Record a new pattern at the next bar · starts playback" disabled={locked} onClick={() => void useEditor.getState().recordSlot(node.id, row)}>●</button>}
                <button className="empty-slot" aria-label={`Create pattern in ${name}, scene ${row + 1}`} disabled={locked}
                  title="Select to create or assign a pattern" onDoubleClick={() => add(node, row)} onClick={select}
                  onKeyDown={e => { if (e.key === 'Enter') { e.preventDefault(); add(node, row); } }}>＋</button>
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
  </div>;
}
