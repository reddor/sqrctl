import { useCallback, useEffect, useState } from 'react';
import { SqrctlClient } from '../core/client';
import { WsTransport } from '../core/wsTransport';
import { openVst3Editor } from '../core/vst3Editor';
import { Vst3EditorView } from './Vst3EditorDialog';

// A separate page owns its WebSocket and timers. Selecting another node or
// closing the patch editor does not destroy this native editor session.
export function Vst3EditorWindow({ nodeId, name, wsUrl }: { nodeId: string; name: string; wsUrl: string }) {
  const [closed, setClosed] = useState(false);
  useEffect(() => {
    document.title = `${name} · SQRCTL`;
    window.opener = null;
    const restore = (event: PageTransitionEvent) => { if (event.persisted) location.reload(); };
    window.addEventListener('pageshow', restore);
    return () => window.removeEventListener('pageshow', restore);
  }, [name]);
  const openEditor = useCallback(async (signal: AbortSignal) => {
    if (!nodeId || !wsUrl || !['ws:', 'wss:'].includes(new URL(wsUrl).protocol))
      throw new Error('Invalid plugin window link. Open it from the plugin properties.');
    const client = new SqrctlClient(new WsTransport(wsUrl));
    const disconnect = () => { void client.close().catch(() => {}); };
    if (signal.aborted) throw new Error('Plugin window was closed.');
    signal.addEventListener('abort', disconnect, { once: true });
    try {
      await client.connect();
      if (signal.aborted) throw new Error('Plugin window was closed.');
      const editor = await openVst3Editor(client, nodeId);
      return {
        ...editor,
        close: async () => {
          signal.removeEventListener('abort', disconnect);
          try { if (client.status === 'connected') await editor.close(); }
          finally { await client.close(); }
        },
      };
    } catch (error) {
      signal.removeEventListener('abort', disconnect);
      await client.close(); throw error;
    }
  }, [nodeId, wsUrl]);
  if (closed) return <main className="vst3-editor-closed"><p>Plugin UI closed.</p>
    <button onClick={() => setClosed(false)}>Reopen plugin UI</button></main>;
  return <Vst3EditorView standalone name={name} openEditor={openEditor} onClose={() => {
    setClosed(true); window.close();
  }} />;
}
