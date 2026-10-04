import { useState } from 'react';
import { useEditor } from '../editor/store';
import type { TransportKind } from '../editor/store';
import { guessWsUrl } from '../core/config';

// Shared editing renders in the browser; a LAN audio server owns playback.
// The server's advertised capabilities select this behavior after connecting.
export function ConnectDialog({ onClose }: { onClose: () => void }) {
  const connect = useEditor((s) => s.connect);
  const [kind, setKind] = useState<TransportKind>(() => useEditor.getState().transportKind ?? 'local');
  const [wsUrl, setWsUrl] = useState(() => useEditor.getState().wsUrl ?? guessWsUrl());
  const [error, setError] = useState<string | null>(null);
  const [pending, setPending] = useState(false);

  const doConnect = async () => {
    if (pending) return;
    setPending(true);
    setError(null);
    try {
      await connect(kind, kind === 'ws' ? { wsUrl } : undefined);
      onClose();
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally { setPending(false); }
  };

  return (
    <div className="overlay" onClick={() => { if (!pending) onClose(); }}>
      <div className="dialog" role="dialog" aria-modal="true" aria-labelledby="connect-title" onClick={(e) => e.stopPropagation()}>
        <h2 id="connect-title">Connect to engine</h2>

        <div className="row">
          <label htmlFor="connect-kind" style={{ width: 70 }}>Transport</label>
          <select id="connect-kind" disabled={pending} value={kind} onChange={(e) => setKind(e.target.value as TransportKind)} style={{ flex: 1 }}>
            <option value="local">This browser</option>
            <option value="ws">Shared engine / LAN audio server</option>
          </select>
        </div>

        {kind === 'ws' && (
          <div className="row">
            <label htmlFor="connect-url" style={{ width: 70 }}>URL</label>
            <input id="connect-url" type="url" disabled={pending} spellCheck={false} value={wsUrl} onChange={(e) => setWsUrl(e.target.value)} style={{ flex: 1, minWidth: 0 }} />
          </div>
        )}

        {kind === 'local' && (
          <p className="prop-error" style={{ color: 'var(--text-dim)', margin: 0 }}>
            Work locally in this browser. Your local project is restored automatically.
          </p>
        )}
        {kind === 'ws' && <p className="muted">A shared editing server keeps the project in sync while each browser plays locally. A LAN audio server handles playback centrally for everyone.</p>}

        {error && <div className="prop-error">{error}</div>}

        <div className="actions">
          <button disabled={pending} onClick={onClose}>Cancel</button>
          <button className="primary" disabled={pending} onClick={doConnect}>
            {pending ? 'Connecting…' : 'Connect'}
          </button>
        </div>
      </div>
    </div>
  );
}
