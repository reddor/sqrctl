import { useState } from 'react';
import { useEditor } from '../editor/store';
import type { TransportKind } from '../editor/store';
import { guessWsUrl } from '../core/config';

// Choose how to talk to an engine: the bundled local WASM/AudioWorklet (used
// for testing) or a remote WebSocket server. The protocol is identical either
// way, so the editor behaves the same.
export function ConnectDialog({ onClose }: { onClose: () => void }) {
  const connect = useEditor((s) => s.connect);
  const remoteAvailable = useEditor((s) => s.transportKind === 'ws');
  const [kind, setKind] = useState<TransportKind>(() => useEditor.getState().transportKind ?? 'local');
  const [wsUrl, setWsUrl] = useState(() => useEditor.getState().wsUrl ?? guessWsUrl());
  const [error, setError] = useState<string | null>(null);

  const doConnect = async () => {
    setError(null);
    try {
      await connect(remoteAvailable ? kind : 'local', remoteAvailable && kind === 'ws' ? { wsUrl } : undefined);
      onClose();
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    }
  };

  return (
    <div className="overlay" onClick={onClose}>
      <div className="dialog" role="dialog" aria-modal="true" aria-labelledby="connect-title" onClick={(e) => e.stopPropagation()}>
        <h2 id="connect-title">Connect to engine</h2>

        {remoteAvailable && <div className="row">
          <label htmlFor="connect-kind" style={{ width: 70 }}>Transport</label>
          <select id="connect-kind" value={kind} onChange={(e) => setKind(e.target.value as TransportKind)} style={{ flex: 1 }}>
            <option value="local">Local WASM engine (AudioWorklet)</option>
            <option value="ws">Remote WebSocket server</option>
          </select>
        </div>}

        {remoteAvailable && kind === 'ws' && (
          <div className="row">
            <label htmlFor="connect-url" style={{ width: 70 }}>URL</label>
            <input id="connect-url" type="url" spellCheck={false} value={wsUrl} onChange={(e) => setWsUrl(e.target.value)} style={{ flex: 1, minWidth: 0 }} />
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
