import { useEditor } from '../editor/store';
import type { ProjectDownload } from './useProjectDownload';

// Bottom status bar: connection state, engine status, and the last error.
export function StatusBar({ projectDownload }: { projectDownload: ProjectDownload }) {
  const connected = useEditor((s) => s.connected);
  const connectionStatus = useEditor((s) => s.connectionStatus);
  const transportKind = useEditor((s) => s.transportKind);
  const localAudio = useEditor((s) => s.localAudio);
  const engineStatus = useEditor((s) => s.engineStatus);
  const document = useEditor((s) => s.document);
  const lastError = useEditor((s) => s.lastError);
  const audio = useEditor((s) => s.audible);
  const peak = useEditor((s) => s.audioPeak);
  const dirty = useEditor(s => s.dirty);
  const saved = useEditor(s => s.autosavedAt);
  const paused = useEditor(s => !!s.recoveryError || !!s.recoveryDraft);
  const editingPattern = useEditor(s => !!s.patternNode);

  const ok = connectionStatus === 'connected';

  return (
    <div className="statusbar">
      <span className="pill engine-connection">
        <span className={`dot ${ok ? 'ok' : 'err'}`} />
        {transportKind === 'local' ? 'Local WASM engine' : transportKind === 'ws' ? localAudio ? 'WebSocket · browser audio' : 'WebSocket · server audio' : 'Not connected'}
        {!connected && <span> · {connectionStatus}</span>}
      </span>

      {document && <span className="pill patch-counts">{document.nodes.length - 1} nodes · {document.connections.length} {document.connections.length === 1 ? 'wire' : 'wires'}</span>}
      {document && connected && transportKind === 'local' && <span role="status" className={`autosave-state ${paused ? 'has-drops' : ''}`}
        title={saved && !paused ? 'Saved in this browser at ' + new Date(saved).toLocaleTimeString() : undefined}>
        {paused ? 'Autosave paused' : saved ? 'Saved in browser' : 'Saving…'}
      </span>}
      {document && projectDownload.allowed && <button className="project-download" data-modified={dirty}
        aria-label="Download project" aria-keyshortcuts="Control+s Meta+s"
        title={projectDownload.disabled ? projectDownload.pending ? 'Preparing download…' : editingPattern ? 'Close the pattern editor to download' : 'Finish recording to download'
          : (dirty ? 'Changes since opening or downloading' : 'Download project JSON') + ' (Ctrl/Cmd S)'}
        disabled={projectDownload.disabled} onClick={() => void projectDownload.download()}>
        <svg viewBox="0 0 20 20" aria-hidden="true"><path d="M10 2v10m-4-4 4 4 4-4M3 12v4h14v-4" /></svg>
        {projectDownload.pending ? 'Preparing…' : dirty ? 'Download changes' : 'Download'}
      </button>}
      {document && !projectDownload.allowed && dirty && <span>Modified</span>}
      {engineStatus && <span className="pill engine-stats">
        <span>rev {engineStatus.revision} · active {engineStatus.activeRevision ?? '—'} · frame {engineStatus.frame ?? '0'} · </span>
        <span className={engineStatus.droppedEvents ? 'has-drops' : undefined}>dropped {engineStatus.droppedEvents}</span>
      </span>}
      {localAudio && <span className={`pill output-state ${audio ? 'audible' : ''}`}>{audio ? 'Output' : 'Muted'}</span>}
      {peak !== null && <span className="output-meter" title="Local output peak before muting"><meter aria-label="Output peak" min={0} max={1} high={0.95} value={peak} />
        <span className={peak >= 1 ? 'has-drops' : undefined}>{peak >= 1 ? 'Clipping' : peak > 0 ? `${(20 * Math.log10(peak)).toFixed(1)} dB` : 'Silent'}</span>
      </span>}
      {lastError && <div className="status-error" role="alert"><span>{lastError}</span>
        <button aria-label="Dismiss error" onClick={() => useEditor.setState({ lastError: null })}>×</button></div>}
    </div>
  );
}
