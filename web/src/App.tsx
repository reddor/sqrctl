import { useEffect, useRef, useState } from 'react';
import { useEditor } from './editor/store';
import { GraphEditor } from './ui/GraphEditor';
import { ErrorBoundary } from './ui/ErrorBoundary';
import { Palette } from './ui/Palette';
import { Properties } from './ui/Properties';
import { Toolbar } from './ui/Toolbar';
import { StatusBar } from './ui/StatusBar';
import { ConnectDialog } from './ui/ConnectDialog';
import { resolveConfig } from './core/config';
import { SavePresetDialog } from './ui/PresetLibrary';
import { PatternEditor } from './ui/PatternEditor';

export function App() {
  const [dialogOpen, setDialogOpen] = useState(false);
  const connect = useEditor((s) => s.connect);
  const document = useEditor((s) => s.document);
  const connected = useEditor((s) => s.connected);
  const recovery = useEditor((s) => s.recoveryDraft);
  const recoveryError = useEditor((s) => s.recoveryError);
  const presetToSave = useEditor((s) => s.presetToSave);
  const patternNode = useEditor((s) => s.patternNode);
  const pattern = document?.nodes.find((n) => n.id === patternNode);
  useEffect(() => { if (patternNode && !pattern) useEditor.getState().closePattern(); }, [patternNode, pattern]);
  const seeded = useRef(false);

  // On load, prefer a server-provided WebSocket endpoint (remote/multiplayer
  // engine). Otherwise try the bundled local WASM engine; if that is not
  // available (e.g. the editor is served by a plain HTTP server), fall back to
  // a same-origin WebSocket. Either path speaks the identical protocol, so the
  // editor is the same. Failures surface in the status bar and reopen the
  // connect dialog.
  useEffect(() => {
    let cancelled = false;
    (async () => {
      const cfg = await resolveConfig();
      if (cancelled) return;
      if (cfg.localEngine === false) {
        try {
          await connect('ws', cfg.wsUrl ? { wsUrl: cfg.wsUrl } : undefined);
        } catch {
          setDialogOpen(true);
        }
        return;
      }
      try {
        await connect('local');
      } catch {
        // No local engine available (not served by the Vite dev server): try a
        // same-origin WebSocket endpoint instead.
        try {
          await connect('ws');
        } catch {
          setDialogOpen(true);
        }
      }
    })();
    return () => { cancelled = true; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Seed an empty document with a bare audio output so a fresh session is
  // not a blank canvas. Only runs once the document is loaded.
  useEffect(() => {
    if (!document || !connected || recovery || seeded.current) return;
    seeded.current = true;
    const hasOutput = document.nodes.some((n) => n.type === 'audio.output');
    if (!hasOutput) {
      void useEditor.getState().createNode('audio.output', [640, 220]);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [document, connected, recovery]);

  useEffect(() => {
    const flush = () => useEditor.getState().flushRecovery();
    const unload = (event: BeforeUnloadEvent) => { flush(); if (useEditor.getState().dirty && useEditor.getState().recoveryError) { event.preventDefault(); event.returnValue = ''; } };
    window.addEventListener('pagehide', flush);
    window.addEventListener('beforeunload', unload);
    const visibility = () => { if (globalThis.document.visibilityState === 'hidden') flush(); };
    globalThis.document.addEventListener('visibilitychange', visibility);
    return () => { window.removeEventListener('pagehide', flush); window.removeEventListener('beforeunload', unload); globalThis.document.removeEventListener('visibilitychange', visibility); };
  }, []);

  return (
    <div className="app">
      <div>
        <Toolbar onOpenConnect={() => setDialogOpen(true)} />
        {recovery && <div className="recovery-banner" role="status">
          <span>A recovery copy from {new Date(recovery.savedAt).toLocaleString()} is available.</span>
          <button disabled={!connected} onClick={() => void useEditor.getState().restoreRecovery()}>Restore recovery</button>
          <button onClick={() => useEditor.getState().discardRecovery()}>Discard recovery</button>
        </div>}
        {recoveryError && <div className="recovery-banner prop-error" role="alert">{recoveryError}</div>}
      </div>
      <div className="body">
        <Palette />
        <ErrorBoundary>
          <GraphEditor />
        </ErrorBoundary>
        <Properties />
      </div>
      <StatusBar />
      {dialogOpen && <ConnectDialog onClose={() => setDialogOpen(false)} />}
      {presetToSave && <SavePresetDialog key={presetToSave} nodeId={presetToSave} />}
      {pattern && <PatternEditor key={pattern.id + ':' + pattern.incarnation} initialNode={pattern} />}
    </div>
  );
}
