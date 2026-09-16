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
import { PatternEditor, type PatternEditorHandle } from './ui/PatternEditor';
import { AudioActivation } from './ui/AudioActivation';
import { Mixer } from './ui/Mixer';
import { SequencingWorkspace } from './ui/SequencingWorkspace';

export function App() {
  const [dialogOpen, setDialogOpen] = useState(false);
  const [mixerOpen, setMixerOpen] = useState(true);
  const [editorMixerOpen, setEditorMixerOpen] = useState(false);
  const connect = useEditor((s) => s.connect);
  const document = useEditor((s) => s.document);
  const connected = useEditor((s) => s.connected);
  const needsAudioActivation = useEditor((s) => s.connected && s.localAudio && !s.audioActivated);
  const recovery = useEditor((s) => s.recoveryDraft);
  const recoveryError = useEditor((s) => s.recoveryError);
  const localRecovery = useEditor((s) => s.transportKind === 'local');
  const presetToSave = useEditor((s) => s.presetToSave);
  const patternNode = useEditor((s) => s.patternNode);
  const patternId = useEditor(s => s.patternId), workspace = useEditor(s => s.workspace);
  const pattern = document?.nodes.find((n) => n.id === patternNode);
  const patternEditor = useRef<PatternEditorHandle>(null);
  const switchWorkspace = async (view: typeof workspace) => {
    if (pattern && !await patternEditor.current?.applyAndClose()) return;
    useEditor.getState().setWorkspace(view);
  };
  useEffect(() => { if (!patternNode) setEditorMixerOpen(false); }, [patternNode]);
  useEffect(() => { if (patternNode && !pattern) useEditor.getState().closePattern(); }, [patternNode, pattern]);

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
        <Toolbar onOpenConnect={() => setDialogOpen(true)} onWorkspaceSelect={switchWorkspace} mixerOpen={pattern ? editorMixerOpen : mixerOpen} onToggleMixer={() => pattern ? setEditorMixerOpen(open => !open) : setMixerOpen(open => !open)} />
        {localRecovery && recovery && <div className="recovery-banner" role="status">
          <span>A recovery copy from {new Date(recovery.savedAt).toLocaleString()} is available.</span>
          <button disabled={!connected} onClick={() => void useEditor.getState().restoreRecovery()}>Restore recovery</button>
          <button onClick={() => useEditor.getState().discardRecovery()}>Discard recovery</button>
        </div>}
        {localRecovery && recoveryError && <div className="recovery-banner prop-error" role="alert">{recoveryError}</div>}
      </div>
      <ErrorBoundary><Mixer open={pattern ? editorMixerOpen : mixerOpen} /></ErrorBoundary>
      <div className="workspace-content" hidden={!!pattern}>
      {workspace === 'patch' ? <div className="body">
        <Palette />
        <ErrorBoundary>
          <GraphEditor />
        </ErrorBoundary>
        <Properties />
      </div> : <ErrorBoundary><SequencingWorkspace /></ErrorBoundary>}
      </div>
      {pattern && <ErrorBoundary><PatternEditor ref={patternEditor} key={pattern.id + ':' + pattern.incarnation + ':' + patternId} initialNode={pattern} patternId={patternId} /></ErrorBoundary>}
      <StatusBar />
      {dialogOpen && <ConnectDialog onClose={() => setDialogOpen(false)} />}
      {presetToSave && <SavePresetDialog key={presetToSave} nodeId={presetToSave} />}
      {needsAudioActivation && <AudioActivation />}
    </div>
  );
}
