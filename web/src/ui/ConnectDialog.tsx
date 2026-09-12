import { useState } from 'react';
import { useEditor } from '../editor/store';
import type { TransportKind } from '../editor/store';

// Choose how to talk to an engine: the bundled local WASM/AudioWorklet (used
// for testing) or a remote WebSocket server. The protocol is identical either
// way, so the editor behaves the same.
export function ConnectDialog({ onClose }: { onClose: () => void }) {
  const connect = useEditor((s) => s.connect);
  const [kind, setKind] = useState<TransportKind>('local');
  const [wsUrl, setWsUrl] = useState('ws://127.0.0.1:8787');
  const [error, setError] = useState<string | null>(null);

  const doConnect = async () => {
    setError(null);
    try {
      await connect(kind, kind === 'ws' ? { wsUrl } : undefined);
      onClose();
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    }
  };

  return (
    <div className="overlay" onClick={onClose}>
      <div className="dialog" onClick={(e) => e.stopPropagation()}>
        <h2>Connect to engine</h2>

        <div className="row">
          <label style={{ width: 70 }}>Transport</label>
          <select value={kind} onChange={(e) => setKind(e.target.value as TransportKind)} style={{ flex: 1 }}>
            <option value="local">Local WASM engine (AudioWorklet)</option>
            <option value="ws">Remote WebSocket server</option>
          </select>
        </div>

        {kind === 'ws' && (
          <div className="row">
            <label style={{ width: 70 }}>URL</label>
            <input value={wsUrl} onChange={(e) => setWsUrl(e.target.value)} style={{ flex: 1 }} />
          </div>
        )}

        {kind === 'local' && (
          <p className="prop-error" style={{ color: 'var(--text-dim)', margin: 0 }}>
            The engine compiles and renders the whole graph in a WASM AudioWorklet. Audio starts muted;
            enable it from the toolbar.
          </p>
        )}

        {error && <div className="prop-error">{error}</div>}

        <div className="actions">
          <button onClick={onClose}>Cancel</button>
          <button className="primary" onClick={doConnect}>
            Connect
          </button>
        </div>
      </div>
    </div>
  );
}
