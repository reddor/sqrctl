import { useEditor } from '../editor/store';
import type { LiveSelection } from './useLiveSelection';

export function LiveSelectionTools({ selection, anchorName, quantization, locked }: {
  selection: LiveSelection;
  anchorName?: string;
  quantization: number;
  locked: boolean;
}) {
  const { selected, actions, transfer, setTransfer } = selection;
  const launch = useEditor(s => s.launchPatterns);
  const canLaunch = useEditor(s => s.connected && !s.sequenceBusy);
  const count = selected.length, channels = actions.channels.length;
  const control = (action: 'stop' | 'return') => void launch(actions.channels.map(nodeId => ({ nodeId, action })), quantization);
  const summary = <strong className="live-count" role="status">{count} {count === 1 ? 'slot' : 'slots'} selected
    {channels > 0 && <small>{channels} {channels === 1 ? 'channel' : 'channels'}</small>}
  </strong>;
  if (transfer && count) return <>
    {summary}
    <span>Choose an empty destination for {anchorName}, scene {selected[0].row + 1}. The selection keeps its spacing.</span>
    <button onClick={() => setTransfer(null)}>Cancel</button>
  </>;
  return <div className="live-selection-tools">
    {summary}
    <button disabled={!selection.hasSlots} onClick={selection.selectAll}>Select all</button>
    <button onClick={selection.clear}>Deselect</button>
    {count ? <>
      <button className="primary" aria-label="Launch selected" disabled={!canLaunch || !actions.launch?.length}
        onClick={() => actions.launch && void launch(actions.launch, quantization)}>▶ Launch<span> selected</span></button>
      <button aria-label="Stop selected" disabled={!canLaunch} onClick={() => control('stop')}>Stop<span> selected</span></button>
      <button aria-label="Return selected" title="Return selected channels to the arrangement" disabled={!canLaunch} onClick={() => control('return')}>Return<span> selected</span></button>
      <button className="live-move" disabled={locked} onClick={() => setTransfer('Move')}>Move slots</button>
      <button disabled={locked} onClick={() => setTransfer('Copy')}>Copy slots</button>
      <button disabled={locked} title="Keep source patterns and arrangement clips" onClick={() => void selection.edit()}>Clear slots</button>
      {!actions.launch && <span className="live-conflict">Choose one pattern per channel to launch.</span>}
    </> : <span className="muted">Tap pattern names to select them together.</span>}
  </div>;
}
