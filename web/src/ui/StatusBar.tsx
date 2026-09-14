import { useEditor } from '../editor/store';

// Bottom status bar: connection state, engine status, and the last error.
export function StatusBar() {
  const connected = useEditor((s) => s.connected);
  const connectionStatus = useEditor((s) => s.connectionStatus);
  const transportKind = useEditor((s) => s.transportKind);
  const localAudio = useEditor((s) => s.localAudio);
  const engineStatus = useEditor((s) => s.engineStatus);
  const document = useEditor((s) => s.document);
  const lastError = useEditor((s) => s.lastError);
  const audio = useEditor((s) => s.audible);
  const peak = useEditor((s) => s.audioPeak);

  const ok = connectionStatus === 'connected';

  return (
    <div className="statusbar">
      <span className="pill">
        <span className={`dot ${ok ? 'ok' : 'err'}`} />
        {transportKind === 'local' ? 'Local WASM engine' : transportKind === 'ws' ? localAudio ? 'WebSocket · browser audio' : 'WebSocket · server audio' : 'Not connected'}
        {!connected && <span> · {connectionStatus}</span>}
      </span>

      {engineStatus && (
        <span className="pill">
          rev {engineStatus.revision} · active {engineStatus.activeRevision ?? '—'} · frame{' '}
          {engineStatus.frame ?? '0'} · dropped {engineStatus.droppedEvents}
        </span>
      )}

      {document && <span className="pill">{document.nodes.length} nodes · {document.connections.length} wires</span>}
      {audio && <span className="pill" style={{ color: 'var(--signal)' }}>audible</span>}
      {peak !== null && <span className="output-meter" title="Local output peak before muting"><meter aria-label="Output peak" min={0} max={1} high={0.95} value={peak} />{peak >= 1 ? 'Clipping' : peak > 0 ? `${(20 * Math.log10(peak)).toFixed(1)} dB` : 'Silent'}</span>}
      <span className="spacer" style={{ flex: 1 }} />
      {lastError && <span className="pill" style={{ color: 'var(--danger)' }}>{lastError}</span>}
    </div>
  );
}
