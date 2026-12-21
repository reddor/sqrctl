import { useState } from 'react';
import { hasPendingRecording, transportRecordingNode, useEditor } from '../editor/store';
import { MidiControl } from './MidiControl';
import { MainMenu } from './MainMenu';
import type { SqrctlConfig } from '../core/config';
import './toolbar.css';

// A shared set of quiet, monochrome icons for application and transport actions.
function Icon({ name }: { name: 'undo' | 'redo' | 'start' | 'back' | 'play' | 'stop' | 'forward' | 'mixer' | 'audio' | 'muted' | 'panic' }) {
  const paths = {
    undo: 'M8 5 3 10l5 5M3 10h10a7 7 0 0 1 7 7',
    redo: 'm16 5 5 5-5 5m5-5H11a7 7 0 0 0-7 7',
    start: 'M5 5v14m14-14-10 7 10 7Z',
    back: 'm16 5-10 7 10 7Z',
    play: 'm7 4 13 8-13 8Z',
    stop: 'M5 5h14v14H5Z',
    forward: 'm8 5 10 7-10 7Z',
    mixer: 'M5 3v8m0 4v6m7-18v2m0 4v12m7-18v11m0 4v3M2 11h6v4H2Zm7-6h6v4H9Zm7 9h6v4h-6Z',
    audio: 'M4 9h4l5-5v16l-5-5H4Zm13-1a6 6 0 0 1 0 8m3-11a10 10 0 0 1 0 14',
    muted: 'M4 9h4l5-5v16l-5-5H4Zm13 0 5 6m0-6-5 6',
    panic: 'M12 4v9m0 4v1M8 2h8l6 6v8l-6 6H8l-6-6V8Z',
  };
  return <svg viewBox="0 0 24 24" aria-hidden="true"><path d={paths[name]} /></svg>;
}

export function Toolbar({ config, onOpenConnect, onProjectLoaded, mixerOpen, onToggleMixer, samplesOpen, onToggleSamples, onWorkspaceSelect, onRecord }: {
  samplesOpen: boolean; onToggleSamples: () => void;
  config: SqrctlConfig;
  onProjectLoaded: () => void;
  onOpenConnect: () => void; mixerOpen: boolean; onToggleMixer: () => void;
  onWorkspaceSelect: (view: 'patch' | 'arrange' | 'live') => Promise<void>;
  onRecord: () => Promise<void>;
}) {
  const connected = useEditor((s) => s.connected);
  const workspace = useEditor(s => s.workspace);
  const take = useEditor(s => s.engineStatus?.sequencing?.take);
  const editing = useEditor(s => !!s.patternNode);
  const recording = take && ['pending', 'recording', 'finishing'].includes(take.state);
  const connectionBlocked = useEditor(s => !!s.patternNode || hasPendingRecording(s));
  const connectionStatus = useEditor((s) => s.connectionStatus);
  const transportKind = useEditor((s) => s.transportKind);
  const canUndo = useEditor((s) => s.canUndo), canRedo = useEditor((s) => s.canRedo);
  const undoLabel = useEditor((s) => s.undoLabel), redoLabel = useEditor((s) => s.redoLabel);
  const dirty = useEditor((s) => s.dirty), autosavedAt = useEditor((s) => s.autosavedAt);
  const localAudio = useEditor((s) => s.localAudio), audible = useEditor((s) => s.audible);
  const recoveryError = useEditor(s => s.recoveryError);
  const saveHint = recoveryError ? recoveryError : transportKind === 'local' && autosavedAt ? `Saved in this browser at ${new Date(autosavedAt).toLocaleTimeString()}${dirty ? ' · Changes since last download' : ''}` : dirty ? 'Changes since last download' : 'No changes since opening or downloading';
  const engineLabel = transportKind === 'ws' ? localAudio ? 'Shared editing' : 'Audio server' : 'Local';

  return <header className="toolbar" aria-label="Application and transport">
    <MainMenu config={config} onOpenConnect={onOpenConnect} onProjectLoaded={onProjectLoaded} />
    <div className="toolbar-navigation">
      <button className="mixer-visibility" aria-label="Mixer" aria-pressed={mixerOpen} aria-expanded={mixerOpen} aria-controls="global-mixer" title={mixerOpen ? 'Hide mixer' : 'Show mixer'} onClick={onToggleMixer}><Icon name="mixer" />Mixer</button>
      <button aria-pressed={samplesOpen} aria-expanded={samplesOpen} aria-controls="sample-library" title="Browse and audition samples" disabled={editing} onClick={onToggleSamples}>
        <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M2 9v6m4-10v14m4-17v20m4-16v12m4-9v6m4-4v2" /></svg>Samples
      </button>
      <nav className="workspace-switch" aria-label="Workspace">{(['patch', 'arrange', 'live'] as const).map(view => <button key={view} title={editing ? 'Apply changes and return to ' + view : undefined} aria-pressed={!editing && workspace === view} onClick={() => void onWorkspaceSelect(view)} onDragEnter={() => { if (!editing) useEditor.getState().setWorkspace(view); }}>{view[0].toUpperCase() + view.slice(1)}</button>)}</nav>
    </div>
    <TransportBar onRecord={onRecord} />
    <div className="toolbar-project">
      {(config.menu?.connect ?? transportKind === 'ws') ? <button className="engine-button" disabled={connectionBlocked} onClick={onOpenConnect} aria-label="Connect to engine" title={`${engineLabel} · ${connectionStatus}`}>
        <span className={`engine-dot ${connected ? 'online' : ''}`} />
        {engineLabel}
        <span className="engine-chevron">⌄</span>
      </button> : <span className="engine-button" title={`${engineLabel} · ${connectionStatus}`}>
        <span className={`engine-dot ${connected ? 'online' : ''}`} />{engineLabel}
      </span>}
      {!connected && transportKind && <button onClick={() => void useEditor.getState().reconnect()}>Reconnect</button>}
      <span className="toolbar-divider" />
      <div className="toolbar-group">
        <button className="toolbar-icon" aria-label="Undo" title={`Undo ${undoLabel} (Ctrl/Cmd Z)`} disabled={!connected || !canUndo || !!recording || editing} onClick={() => void useEditor.getState().undo()}><Icon name="undo" /></button>
        <button className="toolbar-icon" aria-label="Redo" title={`Redo ${redoLabel} (Ctrl/Cmd Shift Z)`} disabled={!connected || !canRedo || !!recording || editing} onClick={() => void useEditor.getState().redo()}><Icon name="redo" /></button>
      </div>
      <span className={`patch-state ${dirty || recoveryError ? 'modified' : ''}`} title={saveHint} aria-label={saveHint} />
    </div>

    <div className="toolbar-views">
      <MidiControl />
      {localAudio && <button aria-label={audible ? 'Mute audio output' : 'Enable audio output'} aria-pressed={audible} disabled={!connected} title="Toggle audible output" onClick={() => void useEditor.getState().setAudible(!audible)}><Icon name={audible ? 'audio' : 'muted'} />Audio</button>}
      <button className="toolbar-icon panic-button" aria-label="Panic" title="All notes off" disabled={!connected} onClick={() => void useEditor.getState().panic()}><Icon name="panic" /></button>
    </div>
  </header>;
}

function TransportBar({ onRecord }: { onRecord: () => Promise<void> }) {
  const connected = useEditor((s) => s.connected);
  const doc = useEditor((s) => s.document);
  const status = useEditor((s) => s.engineStatus);
  const playing = useEditor((s) => s.playing);
  const take = status?.sequencing?.take;
  const committedTake = useEditor(s => s.committedTake);
  const sequenceBusy = useEditor(s => s.sequenceBusy);
  const armed = useEditor(s => s.recordArmed);
  const notes = useEditor(transportRecordingNode);
  const arrange = useEditor(s => s.workspace === 'arrange' && !s.patternNode);
  const recordTitle = notes && arrange ? `Record a new pattern on ${notes.name || notes.id} at the next bar · arms while stopped`
    : notes ? 'Add MIDI notes to the selected pattern · arms while stopped' : 'Record Live launches into the arrangement · arms while stopped';
  const recording = !!status?.sequencing?.take && ['pending', 'recording', 'finishing'].includes(status.sequencing.take.state);
  const [positionDraft, setPositionDraft] = useState<string | null>(null);
  const beat = status?.beat ?? 0;
  const tempoWired = doc?.connections.some((e) => e.to === 'master' && e.input === 'bpm');
  const tempo = tempoWired ? status?.tempo ?? 120 : doc?.nodes.find((n) => n.id === 'master')?.parameters.bpm?.[0] ?? 120;
  const jump = (position: number) => void useEditor.getState().seek(position);
  const commitPosition = () => {
    if (positionDraft !== null && positionDraft.trim() && Number.isFinite(Number(positionDraft))) jump(Number(positionDraft));
    setPositionDraft(null);
  };
  return <div className="transport-bar" role="group" aria-label="Transport">
    <div className="transport-buttons">
      <button className="toolbar-icon" aria-label="Return to start" title="Return to beat 0" disabled={!connected} onClick={() => jump(0)}><Icon name="start" /></button>
      <button className="toolbar-icon" aria-label="Back one beat" title="Back one beat" disabled={!connected} onClick={() => jump(beat - 1)}><Icon name="back" /></button>
      <button className={`toolbar-icon transport-play ${playing ? 'is-playing' : ''}`} aria-label="Play" aria-pressed={playing} title="Play" disabled={!connected} onClick={() => void useEditor.getState().play()}><Icon name="play" /></button>
      <button className="toolbar-icon" aria-label="Stop" title="Stop at current position" disabled={!connected} onClick={() => void useEditor.getState().stop()}><Icon name="stop" /></button>
      <button className="toolbar-icon" aria-label="Forward one beat" title="Forward one beat" disabled={!connected} onClick={() => jump(beat + 1)}><Icon name="forward" /></button>
      <button className={`arrangement-record ${recording ? 'is-recording' : armed ? 'is-armed' : ''}`} aria-label={take?.state === 'pending' ? 'Cancel queued recording' : recording ? 'Finish recording' : armed ? 'Disarm recording' : notes ? 'Record pattern' : 'Record arrangement'} title={take?.state === 'pending' ? 'Recording starts at the next bar · click to cancel' : recording ? 'Finish and save this take' : armed ? 'Armed · press Play to record, or click to disarm' : recordTitle} aria-pressed={recording || armed} disabled={!connected || sequenceBusy} onClick={() => void onRecord()}>{take?.state === 'pending' ? '◷' : recording ? '■' : '●'}</button>
      {take?.state === 'ready' && take.id !== committedTake && <><button onClick={() => void useEditor.getState().finishRecording()} disabled={sequenceBusy}>Insert take</button><button onClick={() => useEditor.getState().discardRecording()} disabled={sequenceBusy}>Discard take</button></>}
    </div>
    <label className="transport-readout transport-position"><span>Beats</span>
      <input aria-label="Play position in beats" title="Position in beats · Enter a value to seek" type="number" min={0} step={1} disabled={!connected} value={positionDraft ?? beat.toFixed(2)}
        onChange={(e) => setPositionDraft(e.target.value)} onBlur={commitPosition}
        onKeyDown={(e) => { if (e.key === 'Enter') e.currentTarget.blur(); if (e.key === 'Escape') setPositionDraft(null); }} />
    </label>
    <label className="transport-readout transport-tempo"><span>BPM</span>
      <input aria-label="Tempo" type="number" value={Number(tempo.toFixed(2))} disabled={!connected || tempoWired || recording} title={tempoWired ? 'Tempo follows the master BPM connection' : 'Master tempo'} min={1} max={1000}
        onChange={(e) => { const next = e.target.valueAsNumber; if (Number.isFinite(next) && next >= 1 && next <= 1000) void useEditor.getState().setTempo(next); }} />
    </label>
  </div>;
}
