import { useRef } from 'react';
import { useEditor } from '../editor/store';

// Top toolbar: connection control, transport, and document load/save.
export function Toolbar({ onOpenConnect }: { onOpenConnect: () => void }) {
  const connected = useEditor((s) => s.connected);
  const connectionStatus = useEditor((s) => s.connectionStatus);
  const transportKind = useEditor((s) => s.transportKind);
  const canUndo = useEditor((s) => s.canUndo);
  const canRedo = useEditor((s) => s.canRedo);
  const undoLabel = useEditor((s) => s.undoLabel);
  const redoLabel = useEditor((s) => s.redoLabel);
  const dirty = useEditor((s) => s.dirty);
  const autosavedAt = useEditor((s) => s.autosavedAt);
  const fileRef = useRef<HTMLInputElement>(null);

  const save = () => {
    const text = useEditor.getState().saveDocument();
    const blob = new Blob([text], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = 'patch.json';
    a.click();
    URL.revokeObjectURL(url);
    useEditor.getState().markSaved();
  };

  const onFile = (event: React.ChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0];
    if (!file) return;
    file.text().then((text) => useEditor.getState().loadDocument(text)).catch(useEditor.getState().reportError);
    event.target.value = '';
  };

  return (
    <div className="toolbar">
      <span className="pill" style={{ fontWeight: 600 }}>
        SQRCTL
      </span>
      <button
        onClick={onOpenConnect}
        className={connected ? undefined : 'primary'}
        title="Connect to an engine"
      >
        {transportKind === 'local' ? 'Local engine' : transportKind === 'ws' ? 'WebSocket' : 'Connect'}
        <span
          className="badge"
          style={{
            marginLeft: 8,
            color: connectionStatus === 'connected' ? 'var(--signal)' : 'var(--text-dim)',
          }}
        >
          {connectionStatus}
        </span>
      </button>

      {!connected && transportKind && <button onClick={() => void useEditor.getState().reconnect()}>Reconnect</button>}

      <span className="divider" />
      <button aria-label="Undo" title={`Undo ${undoLabel} (Ctrl/Cmd Z)`} disabled={!connected || !canUndo} onClick={() => void useEditor.getState().undo()}>↶ Undo</button>
      <button aria-label="Redo" title={`Redo ${redoLabel} (Ctrl/Cmd Shift Z)`} disabled={!connected || !canRedo} onClick={() => void useEditor.getState().redo()}>↷ Redo</button>
      <button onClick={() => fileRef.current?.click()}>Load patch…</button>
      <input ref={fileRef} type="file" accept=".json" hidden onChange={onFile} />
      <button onClick={save}>Save patch…</button>
      <span className="save-status" title={autosavedAt ? `Recovery copy saved ${new Date(autosavedAt).toLocaleTimeString()}` : undefined}>{dirty ? autosavedAt ? 'Modified · recovery saved' : 'Modified' : 'Saved'}</span>

      <span className="spacer" />
      {connected && <TransportBar />}
    </div>
  );
}

// Transport + audible controls, shown only while connected.
function TransportBar() {
  const play = useEditor((s) => s.play);
  const stop = useEditor((s) => s.stop);
  const panic = useEditor((s) => s.panic);
  const setTempo = useEditor((s) => s.setTempo);
  const setAudible = useEditor((s) => s.setAudible);
  const document = useEditor((s) => s.document);
  const status = useEditor((s) => s.engineStatus);
  const audible = useEditor((s) => s.audible);
  const playing = useEditor((s) => s.playing);
  const localAudio = useEditor((s) => s.localAudio);

  const tempo = document?.nodes.find((n) => n.id === 'master')?.parameters.bpm?.[0] ?? 120;
  const tempoWired = document?.connections.some((e) => e.to === 'master' && e.input === 'bpm');
  void status;

  return (
    <div className="group">
      <button className={playing ? 'primary' : undefined} onClick={() => void play()}>
        ▶ Play
      </button>
      <button onClick={() => void stop()}>■ Stop</button>
      <button className="danger" onClick={() => void panic()}>
        Panic
      </button>
      <span className="divider" />
      <label className="group" style={{ gap: 6 }}>
        Tempo
        <input
          type="number"
          value={tempo}
          disabled={tempoWired}
          title={tempoWired ? 'BPM is driven by the master node connection' : 'Master BPM'}
          min={1}
          max={1000}
          style={{ width: 64 }}
          onChange={(e) => void setTempo(parseFloat(e.target.value) || 120)}
        />
      </label>
      {localAudio && <button
        onClick={() => void setAudible(!audible)}
        className={audible ? 'primary' : undefined}
        title="Toggle audible output"
      >
        {audible ? '🔊 Audible' : '🔇 Muted'}
      </button>}
    </div>
  );
}
